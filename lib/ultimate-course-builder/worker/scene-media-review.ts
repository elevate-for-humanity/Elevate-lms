import type { SupabaseClient } from '@supabase/supabase-js';
import { storedLicensedMediaMetadata } from '@/lib/media/licensed-course-media';
import { hasCourseLicense } from '../adapters/platform-media';
import type { UltimateCredentialProfile } from '../core/types';
import { sceneMediaIntake } from './scene-media-intake';

export class SceneReviewError extends Error {
  constructor(message: string, public status = 409) { super(message); }
}

interface Candidate {
  assetId: string;
  title: string;
  previewUrl: string;
  contentSha256: string;
  visibleActions: string[];
  providerItemId: string;
}

async function courseFootage(db: SupabaseClient, courseId: string) {
  const { data, error } = await db.from('course_videos')
    .select('id,title,licensed_media_entitlements!inner(provider,provider_item_id,item_url,license_document_url,metadata)')
    .eq('course_id', courseId).eq('status', 'ready').eq('asset_role', 'source_broll')
    .order('id');
  if (error) throw error;
  // Many lesson placements point at the same footage. Present one source per
  // digest, never one candidate per placement or a stale saved playback URL.
  const sources = new Map<string, Omit<Candidate, 'previewUrl'> & { path: string }>();
  for (const row of data ?? []) {
    const relation = row.licensed_media_entitlements;
    const entitlement = Array.isArray(relation) ? relation[0] : relation;
    if (!entitlement || !hasCourseLicense(entitlement, courseId)) continue;
    const metadata = entitlement.metadata;
    const file = storedLicensedMediaMetadata(metadata);
    const digest = metadata.courseReadySha256 ?? metadata.sha256;
    const observation = metadata.visual_observation;
    if (!file || !String(metadata.mime_type).startsWith('video/') ||
        !/^[a-f0-9]{64}$/i.test(digest) || sources.has(digest) ||
        observation?.method !== 'sampled-frame-inspection' || observation.contentSha256 !== digest ||
        !(Date.parse(observation.reviewedAt) <= Date.now()) ||
        !Array.isArray(observation.sampleFractions) || !observation.sampleFractions.length ||
        !observation.sampleFractions.every((f: unknown) => typeof f === 'number' && f >= 0 && f <= 1) ||
        !Array.isArray(observation.visibleActions)) continue;
    const visibleActions = observation.visibleActions.filter((a: unknown) => typeof a === 'string' && a.trim());
    if (!visibleActions.length) continue;
    sources.set(digest, {
      assetId: row.id, title: row.title || 'Course footage', path: file.storage_path,
      contentSha256: digest, visibleActions, providerItemId: entitlement.provider_item_id,
    });
  }
  const candidates: Candidate[] = [];
  for (const { path, ...candidate } of sources.values()) {
    const { data: signed, error } = await db.storage.from('course_videos').createSignedUrl(path, 3600);
    if (error && !/object not found|not_found/i.test(error.message)) throw error;
    if (signed?.signedUrl) candidates.push({ ...candidate, previewUrl: signed.signedUrl });
  }
  return candidates;
}

export async function currentMediaRequest(db: SupabaseClient, actorId: string, runId: string, command?: string) {
  if (!actorId || !runId) throw new SceneReviewError('Missing acquisition request.', 400);
  const { data: run, error } = await db.from('studio_runs')
    .select('id,course_id,context,command,status').eq('id', runId).eq('user_id', actorId)
    .eq('context->>acquisition_mode', 'envato-workspace-batch').maybeSingle();
  if (error) throw error;
  if (!run || run.context?.ultimate_course_id !== run.course_id)
    throw new SceneReviewError('Media acquisition request not found.', 404);
  if (command !== undefined) {
    if (run.command !== command) throw new SceneReviewError('Media request command has changed.', 403);
    if (!['planning', 'running'].includes(run.status))
      throw new SceneReviewError('This media request is no longer active.');
  }
  const { data: build, error: buildError } = await db.from('ultimate_course_builds')
    .select('id,status,updated_at,profile').eq('course_id', run.course_id)
    .order('created_at', { ascending: false }).limit(1).maybeSingle();
  if (buildError) throw buildError;
  if (!build || !['blocked', 'queued'].includes(build.status) || build.profile?.ownerPaused)
    throw new SceneReviewError('This course has no waiting draft available for review.');
  const profile: UltimateCredentialProfile = build.profile;
  const competency = run.context.competency_id;
  const lessonId = profile.canonicalLessonIds?.[competency];
  if (!lessonId || (run.context.canonical_lesson_id && lessonId !== run.context.canonical_lesson_id))
    throw new SceneReviewError('The saved lesson mapping has changed.');
  const scenes = sceneMediaIntake({ ...run.context, canonical_lesson_id: lessonId });
  const { data: lesson, error: lessonError } = await db.from('ultimate_lesson_builds')
    .select('scenes:artifacts->storyboard->storyboard->scenes')
    .eq('build_id', build.id).eq('competency_id', competency).maybeSingle();
  if (lessonError) throw lessonError;
  const storyboard: unknown = lesson?.scenes;
  if (!scenes.length || !Array.isArray(storyboard) || !scenes.every(scene =>
    storyboard.some(saved =>
      saved?.id === scene.sceneId && saved.visualRequirement?.trim() === scene.visualRequirement)))
    throw new SceneReviewError('The current storyboard differs from this request. Refresh the lesson.');
  return { run, build, profile, competency, scenes };
}

async function reviewState(db: SupabaseClient, actorId: string, runId: string) {
  const { run, build, profile, competency, scenes } = await currentMediaRequest(db, actorId, runId);
  const candidates = await courseFootage(db, run.course_id);
  const assignments = profile.sceneAssignments?.[competency] ?? [];
  const reviews = assignments.filter(row =>
    row.reviewedBy && row.reviewedAt && candidates.some(asset =>
      asset.assetId === row.assetId && asset.contentSha256 === row.contentSha256 &&
      asset.providerItemId === row.providerItemId) &&
    scenes.some(scene => scene.sceneId === row.sceneId && scene.visualRequirement === row.visualRequirement)
  ).map(({ sceneId, assetId, relevanceReason }) => ({ sceneId, assetId, relevanceReason }));
  return { build, profile, competency, assignments, view: { buildId: build.id, scenes, candidates, reviews } };
}

export async function loadSceneReview(db: SupabaseClient, actorId: string, runId: string) {
  return (await reviewState(db, actorId, runId)).view;
}

export async function saveSceneReview(db: SupabaseClient, actorId: string, runId: string, input: unknown) {
  const body = input as Record<string, unknown> | null;
  const reason = typeof body?.relevanceReason === 'string' ? body.relevanceReason.trim() : '';
  if (body?.confirmed !== true || reason.length < 12 || reason.length > 1000)
    throw new SceneReviewError('Confirm review and explain the visible action in 12–1000 characters.', 400);
  const { build, profile, competency, assignments, view } = await reviewState(db, actorId, runId);
  const scene = view.scenes.find(row => row.key === body.key);
  const asset = view.candidates.find(row => row.assetId === body.assetId);
  if (build.id !== body.buildId || !scene || scene.visualRequirement !== body.visualRequirement ||
      !asset || asset.contentSha256 !== body.contentSha256)
    throw new SceneReviewError('The draft, scene or licensed source changed. Review the current footage.');
  const others = assignments.filter(row => row.sceneId !== scene.sceneId);
  if (others.some(row => row.assetId === asset.assetId || row.contentSha256 === asset.contentSha256 ||
      row.providerItemId === asset.providerItemId))
    throw new SceneReviewError('This source already covers another scene in this lesson.');
  const receipt = { saved: true as const, sceneId: scene.sceneId, assetId: asset.assetId };
  if (view.reviews.some(row => row.sceneId === scene.sceneId && row.assetId === asset.assetId &&
      row.relevanceReason === reason)) return receipt;
  const now = new Date().toISOString();
  const review = {
    sceneId: scene.sceneId, visualRequirement: scene.visualRequirement, assetId: asset.assetId,
    contentSha256: asset.contentSha256, providerItemId: asset.providerItemId,
    relevanceReason: reason, reviewedAt: now, reviewedBy: actorId,
  };
  const sceneAssignments = { ...profile.sceneAssignments, [competency]: [...others, review] };
  const { data, error } = await db.from('ultimate_course_builds')
    .update({ profile: { ...profile, sceneAssignments }, updated_at: now })
    .eq('id', build.id).eq('status', build.status).eq('updated_at', build.updated_at)
    .select('id').maybeSingle();
  if (error) throw error;
  if (!data) throw new SceneReviewError('Another editor updated this build. Refresh before saving.');
  return receipt;
}
