import { applyRateLimit } from '@/lib/api/withRateLimit';
import { loadHvacTeachingMedia, requireHvacTeachingAccess, teacherCaptionSource, teacherVideoSource } from '@/lib/lms/hvac-teaching-presentation';
import { signedLessonPlayback } from '@/lib/storage/lesson-playback';
import { streamLessonMedia } from '@/lib/storage/lesson-stream';
import { measuredLessonAsset } from '@/lib/video/measured-lesson-assets';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' };
const error = (status: number, message: string) => Response.json({ error: message }, { status, headers });

export async function GET(request: Request, { params }: { params: Promise<{ lessonId: string }> }) {
  const { lessonId } = await params;
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(lessonId)) return error(404, 'Lesson not found');
  const asset = new URL(request.url).searchParams.get('asset') ?? 'video';
  if (asset !== 'video' && asset !== 'captions') return error(400, 'Invalid media type');

  try {
    const access = await requireHvacTeachingAccess();
    if (access.status === 'signed_out') return error(401, 'Sign in to your instructor account');
    if (access.status === 'unavailable') return error(503, 'Teaching access could not be verified');
    if (access.status !== 'authorized') return error(403, 'Teaching license and assignment required');
    const limited = await applyRateLimit(request, 'api', { key: `hvac-teacher-media:${access.userId}` });
    if (limited) {
      for (const [name, value] of Object.entries(headers)) limited.headers.set(name, value);
      return limited;
    }
    const lesson = await loadHvacTeachingMedia(access, lessonId);
    if (!lesson) return error(404, 'Lesson not found');
    if (asset === 'captions' && lesson.film_cues != null) {
      const captions = measuredLessonAsset('captions', {
        durationSeconds: lesson.film_duration,
        captionCues: lesson.film_cues,
      });
      return captions ? new Response(captions.body, {
        headers: { ...headers, 'Content-Type': captions.contentType, 'X-Content-Type-Options': 'nosniff' },
      }) : error(404, 'Captions unavailable');
    }
    const source = asset === 'video' ? teacherVideoSource(lesson) : teacherCaptionSource(lesson);
    if (!source) return error(404, 'Lesson media unavailable');
    return await streamLessonMedia(request, await signedLessonPlayback(access.db, source), asset);
  } catch {
    return error(503, 'Teaching video unavailable');
  }
}
