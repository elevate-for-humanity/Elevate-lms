import 'server-only';
import { getCurrentUser } from '@/lib/auth';
import { findPublishedHvacCourseId } from '@/lib/courses/resolvers';
import { getInstructorCurriculumLicenseStatus } from '@/lib/legal/instructorCurriculumLicense';
import { getApprovedInstructorCurriculumAgreement } from '@/lib/legal/instructorCurriculumAgreementPublication';
import { isAssignedCourseInstructor } from '@/lib/lms/instructor-course-access';
import { HVAC_COURSE_ID, HVAC_PRACTICE_LESSONS } from '@/lib/lms/hvac-workbook-contract';
import { requireAdminClient } from '@/lib/supabase/admin';
import { renderMediaUrl } from '@/lib/ultimate-course-builder/media/playback-source.mjs';
import { orderHvacTeachingLessons, isHvacTeachingLesson } from './hvac-teaching-order.mjs';

export const HVAC_TEACHING_PATH = '/programs/hvac-technician/teach';
export const HVAC_TEACHING_AGREEMENT = HVAC_TEACHING_PATH + '?view=agreement';

// The license check can stop at a missing receipt before reading the assignment.
// A signing invitation must independently confirm this exact course and the text.
export async function canOfferHvacAgreement(
  db: Parameters<typeof isAssignedCourseInstructor>[0],
  userId: string,
  courseId: string,
  license: Awaited<ReturnType<typeof getInstructorCurriculumLicenseStatus>>,
) {
  if (courseId !== HVAC_COURSE_ID || license.authorized ||
      !['unsigned', 'no_license', 'revoked'].includes(license.reason)) return false;
  try {
    if (!(await isAssignedCourseInstructor(db, userId, courseId))) return false;
    const approved = await getApprovedInstructorCurriculumAgreement(db);
    return Boolean(approved && approved.version === license.agreementVersion);
  } catch {
    return false;
  }
}

const assessmentIds = new Set<string>(HVAC_PRACTICE_LESSONS.map(assessment => assessment.id));
const baseMediaFields = 'video_url,film_media_url:content_json->film->>mediaUrl,film_video_url:content_json->film->>videoUrl,film_playback_url:content_json->film->>playbackUrl,film_cues:content_json->film->captionCues,film_duration:content_json->film->durationSeconds,interactive_caption_url:content_json->experience->interactiveVideo->>captionsUrl,film_caption_url:content_json->film->>captionsUrl,scene_caption_url:content_json->film->sceneData->>captionUrl,experience_caption_url:content_json->experience->film->>captionsUrl,experience_scene_caption_url:content_json->experience->film->sceneData->>captionUrl,media_caption_url:content_json->experience->media->>caption_url';

export async function requireHvacTeachingAccess({ offerSigning = false } = {}) {
  const user = await getCurrentUser();
  if (!user) return { status: 'signed_out' } as const;
  const courseId = await findPublishedHvacCourseId();
  if (!courseId) return { status: 'unavailable' } as const;
  const db = await requireAdminClient();
  const license = await getInstructorCurriculumLicenseStatus(db, user.id, { courseId });
  if (offerSigning && !license.authorized && await canOfferHvacAgreement(db, user.id, courseId, license))
    return { status: 'agreement_required' } as const;
  if (!license.authorized) return { status: license.reason === 'unavailable' ? 'unavailable' : 'denied' } as const;
  return { status: 'authorized', db, courseId, userId: user.id } as const;
}

type Access = Extract<Awaited<ReturnType<typeof requireHvacTeachingAccess>>, { status: 'authorized' }>;
type MediaRow = Record<string, unknown>;

function absoluteVideoSource(source: unknown) {
  if (typeof source !== 'string') return null;
  try {
    const url = new URL(source);
    return url.protocol === 'https:' && !url.username && !url.password ? source : null;
  } catch {
    return null;
  }
}

export function teacherVideoSource(row: MediaRow) {
  return absoluteVideoSource(renderMediaUrl({
    mediaUrl: typeof row.film_media_url === 'string' ? row.film_media_url : undefined,
    videoUrl: typeof row.film_video_url === 'string' ? row.film_video_url : undefined,
    playbackUrl: typeof row.film_playback_url === 'string' ? row.film_playback_url : undefined,
  })) ?? absoluteVideoSource(row.video_url);
}

export function teacherCaptionSource(row: MediaRow) {
  return [row.interactive_caption_url, row.film_caption_url, row.scene_caption_url,
    row.experience_caption_url, row.experience_scene_caption_url, row.media_caption_url]
    .map(absoluteVideoSource).find(Boolean) ?? null;
}

export async function loadHvacTeachingPlaylist({ db, courseId }: Access) {
  const [modules, lessons] = await Promise.all([
    db.from('course_modules').select('id,is_published,order_index')
      .eq('course_id', courseId).eq('is_published', true),
    db.from('course_lessons').select(`id,module_id,title,lesson_type,order_index,is_published,${baseMediaFields}`)
      .eq('course_id', courseId).eq('is_published', true),
  ]);
  if (modules.error || lessons.error) throw new Error('HVAC_TEACHING_PLAYLIST_UNAVAILABLE');
  const published = orderHvacTeachingLessons(modules.data ?? [], lessons.data ?? [], assessmentIds) as unknown as MediaRow[];
  return published.map(lesson => ({
    id: String(lesson.id),
    title: String(lesson.title ?? 'HVAC lesson'),
    hasVideo: Boolean(teacherVideoSource(lesson)),
    hasCaptions: Boolean(lesson.film_cues != null || teacherCaptionSource(lesson)),
  }));
}

export async function loadHvacTeachingMedia({ db, courseId }: Access, lessonId: string) {
  const { data: lesson, error } = await db.from('course_lessons')
    .select(`id,module_id,lesson_type,is_published,${baseMediaFields}`)
    .eq('course_id', courseId).eq('id', lessonId).eq('is_published', true).maybeSingle();
  if (error) throw error;
  const row = lesson as unknown as (MediaRow & { module_id?: string }) | null;
  if (!row?.module_id || !isHvacTeachingLesson(row, assessmentIds)) return null;
  const lessonModule = await db.from('course_modules').select('id')
    .eq('course_id', courseId).eq('id', row.module_id).eq('is_published', true).maybeSingle();
  if (lessonModule.error) throw lessonModule.error;
  return lessonModule.data ? row : null;
}
