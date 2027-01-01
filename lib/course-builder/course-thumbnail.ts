import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { generateImageBytes } from '@/lib/ai/image-generator';

/**
 * Course Builder image provisioning (owner direction, Dec 28,
 * 2026 — image creation wired into the course builder through
 * the same shared capability as Studio and the Website Builder:
 * lib/ai/image-generator.ts generateImageBytes, the
 * creation-and-delivery core).
 *
 * A published course with no thumbnail CREATES one at publish:
 * the hero picture is generated for the course's own title and
 * category, its bytes are stored in the public `media` bucket
 * (the persistStudioAsset pattern), and the public URL is
 * written to courses.thumbnail_url — the column that existed
 * since 2026-03 and was never written by any generation step,
 * while generateCourseHero/generateLessonThumbnail sat callerless.
 *
 * Provisioning is best-effort by design: a creation failure
 * leaves thumbnail_url untouched and never blocks a publish —
 * the course's own machinery reports it through the caller's
 * result. No per-image charge is invented for courses: course
 * generation is platform-side work and its image cost rides
 * course generation, as the video pipeline's costs do.
 */
export async function ensureCourseThumbnail(
  db: SupabaseClient<any>,
  courseId: string,
): Promise<{ created: boolean; thumbnailUrl: string | null; reason?: string }> {
  const { data: course, error } = await db
    .from('courses')
    .select('id,title,category,thumbnail_url')
    .eq('id', courseId)
    .maybeSingle();
  if (error || !course) return { created: false, thumbnailUrl: null, reason: 'course_not_found' };
  if (typeof course.thumbnail_url === 'string' && course.thumbnail_url.trim()) {
    return { created: false, thumbnailUrl: course.thumbnail_url };
  }
  try {
    const categoryHint = course.category ? ` in the ${course.category} field` : '';
    const created = await generateImageBytes(
      `Professional, photorealistic hero banner for a workforce training course titled "${course.title}"${categoryHint}. Show diverse students in a modern training environment. Clean, well-lit, corporate training aesthetic. No text overlays.`,
      { size: '1792x1024' },
    );
    const ext = created.contentType === 'image/jpeg' ? 'jpg' : 'png';
    const path = `course-thumbnails/${courseId}-hero.${ext}`;
    const { error: uploadError } = await db.storage
      .from('media')
      .upload(path, created.bytes, { contentType: created.contentType, cacheControl: '31536000', upsert: true });
    if (uploadError) return { created: false, thumbnailUrl: null, reason: 'thumbnail_store_failed' };
    const { data: publicData } = db.storage.from('media').getPublicUrl(path);
    const url = publicData.publicUrl;
    const { error: updateError } = await db
      .from('courses')
      .update({ thumbnail_url: url })
      .eq('id', courseId)
      .is('thumbnail_url', null);
    if (updateError) return { created: false, thumbnailUrl: null, reason: 'thumbnail_write_failed' };
    return { created: true, thumbnailUrl: url };
  } catch {
    return { created: false, thumbnailUrl: null, reason: 'image_creation_failed' };
  }
}
