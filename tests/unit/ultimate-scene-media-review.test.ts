import { it, expect, vi } from 'vitest';
import { sceneMediaIntake } from '@/lib/ultimate-course-builder/worker/scene-media-intake';
import { currentMediaRequest, loadSceneReview, saveSceneReview } from '@/lib/ultimate-course-builder/worker/scene-media-review';
import { buildSceneAssignments } from '@/lib/ultimate-course-builder/instructional/scene-assignments';

const sceneId = 'scene:seg-07-demo';
const visualRequirement = 'Show the complete barber consultation.';
const context = {
  ultimate_course_id: 'course', competency_id: 'barber-a', acquisition_mode: 'envato-workspace-batch',
  media_gaps: [{ sceneId, visualRequirement, reason: 'No footage' }],
};
const contentSha256 = 'a'.repeat(64);
const visual_observation = {
  method: 'sampled-frame-inspection', contentSha256, reviewedAt: '2025-02-05',
  visibleActions: ['Barber speaking to client'], sampleFractions: [0.1, 0.6],
};
const metadata = {
  courseId: 'course', storage_bucket: 'course_videos', storage_path: 'licensed-library/clips/demo.mp4',
  mime_type: 'video/mp4', sha256: contentSha256, visual_observation,
};
const asset = {
  id: 'clip', title: 'Conversation',
  licensed_media_entitlements: {
    provider: 'envato', provider_item_id: 'item', metadata,
    license_document_url: 'https://license.example/clip.pdf',
  },
};
const request = {
  buildId: 'build', key: 'course/barber-a/scene%3Aseg-07-demo', assetId: asset.id, visualRequirement,
  contentSha256, confirmed: true, relevanceReason: '00:13–00:25 shows the client explaining the requested length.',
};

function database() {
  const build = {
    id: 'build', updated_at: '2025-01-01', status: 'blocked',
    profile: { canonicalLessonIds: { 'barber-a': 'lesson' }, title: 'Barber' } as any,
  };
  const scene = { id: sceneId, visualRequirement, stage: 'demonstration' };
  const rows: Record<string, any> = {
    studio_runs: { id: 'run', user_id: 'admin', course_id: 'course', context },
    ultimate_course_builds: { ...build, course_id: 'course' },
    ultimate_lesson_builds: { build_id: 'build', competency_id: 'barber-a', scenes: [scene] },
  };
  const write = vi.fn();
  const sign = vi.fn().mockResolvedValue({ data: { signedUrl: 'https://example.org/private' } });
  const db = {
    storage: { from: () => ({ createSignedUrl: sign }) },
    from(table: string) {
      let found = true;
      let change: any;
      const chain: any = {
        select: () => chain, limit: () => chain,
        eq: (key: string, value: string) => {
          const row = rows[table];
          if (row && (key === 'context->>acquisition_mode' ? row.context.acquisition_mode : row[key]) !== value)
            found = false;
          return chain;
        },
        update: (data: unknown) => { change = data; return chain; },
        order: () => table === 'course_videos' ? { data: [asset, { ...asset, id: 'dup' }] } : chain,
        maybeSingle: async () => {
          if (found && change) {
            write(change);
            Object.assign(rows[table], change);
          }
          return { data: found ? structuredClone(rows[table]) : null };
        },
      };
      return chain;
    },
  };
  return { db: db as any, rows, sign, write, scene };
}

it('validates the live draft before browser work without signing or changing media', async () => {
  const { db, rows, sign, write } = database();
  Object.assign(rows.studio_runs, { status: 'planning', command: 'Acquire clip' });
  const check = () => currentMediaRequest(db, 'admin', 'run', 'Acquire clip');
  await expect(check()).resolves.toMatchObject({ competency: 'barber-a' });
  await expect(currentMediaRequest(db, 'admin', 'run', 'Changed')).rejects.toMatchObject({ status: 403 });
  rows.ultimate_course_builds.profile.ownerPaused = true;
  await expect(check()).rejects.toMatchObject({ status: 409 });
  rows.ultimate_course_builds.profile.ownerPaused = false;
  rows.ultimate_course_builds.status = 'archived';
  await expect(check()).rejects.toMatchObject({ status: 409 });
  delete rows.ultimate_course_builds;
  await expect(check()).rejects.toMatchObject({ status: 409 });
  expect(sign).not.toHaveBeenCalled();
  expect(write).not.toHaveBeenCalled();
});

it('routes legacy stages by course and lesson, rejecting ambiguous duplicates', () => {
  const names = ['seg-07-demo', 'seg-guided-practice', 'seg-10-indep', 'segment-mistake-and-correction'];
  const media_gaps = names.map(name => ({ sceneId: 'scene:' + name, visualRequirement }));
  const scenes = sceneMediaIntake({ ...context, media_gaps });
  expect(scenes.map(row => row.stage)).toEqual([
    'demonstration', 'guided_practice', 'independent_practice', 'mistake_and_correction',
  ]);
  expect(scenes[0].key).toBe(request.key);
  expect(sceneMediaIntake({ ...context, media_gaps: [...media_gaps, media_gaps[0]] })).toEqual([]);
  expect(sceneMediaIntake({ ...context, competency_id: 'another' })[0].key).not.toBe(request.key);
});

it('requires a verified admin review bound to the exact bytes and storyboard before assignment', async () => {
  const { db, rows, write, scene } = database();
  const view = await loadSceneReview(db, 'admin', 'run');
  expect(view.candidates).toHaveLength(1);
  expect(view.scenes[0].lessonId).toBe('lesson');
  expect(write).not.toHaveBeenCalled();
  await saveSceneReview(db, 'admin', 'run', request);
  await saveSceneReview(db, 'admin', 'run', request);
  expect(write).toHaveBeenCalledTimes(1);
  const profile = rows.ultimate_course_builds.profile;
  expect(profile.title).toBe('Barber');
  const mapping = profile.sceneAssignments['barber-a'];
  expect(mapping[0].reviewedBy).toBe('admin');
  const clip = {
    id: 'clip', public_url: 'https://example.org/preview', entitlement_id: 'license',
    license_evidence_url: 'https://license.example/clip.pdf', provider_item_id: 'item',
    content_sha256: contentSha256, visual_observation, mime_type: 'video/mp4', scene_id: scene.id,
    relevance_reason: 'Same scene ID in another lesson',
  };
  expect(buildSceneAssignments([scene], [clip]).gaps).toHaveLength(1);
  expect(buildSceneAssignments([scene], [clip], mapping).gaps).toHaveLength(0);
  expect(buildSceneAssignments([scene], [{ ...clip, content_sha256: 'b'.repeat(64) }], mapping).gaps).toHaveLength(1);
  expect(buildSceneAssignments([{ ...scene, visualRequirement: 'Changed' }], [clip], mapping).gaps).toHaveLength(1);
});

it('rejects another owner and stale or unconfirmed reviews', async () => {
  const { db, write, scene } = database();
  await expect(loadSceneReview(db, 'other', 'run')).rejects.toMatchObject({ status: 404 });
  for (const override of [{ confirmed: false }, { key: 'other' }, { contentSha256: 'other' }, { buildId: 'other' }])
    await expect(saveSceneReview(db, 'admin', 'run', { ...request, ...override })).rejects.toThrow();
  scene.visualRequirement = 'Changed';
  await expect(saveSceneReview(db, 'admin', 'run', request)).rejects.toThrow(/storyboard/);
  expect(write).not.toHaveBeenCalled();
});

it('rejects a concurrent draft change between loading and committing the decision', async () => {
  const { db, rows, write, sign } = database();
  sign.mockImplementationOnce(async () => {
    rows.ultimate_course_builds.updated_at = '2025-04-02';
    return { data: { signedUrl: 'https://example.org/private' } };
  });
  await expect(saveSceneReview(db, 'admin', 'run', request)).rejects.toThrow(/Another editor/);
  expect(write).not.toHaveBeenCalled();
});
