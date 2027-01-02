import { aiGenerateImage } from './ai-service';
import type { GeneratedImage } from './types';

/**
 * High-level image generation helpers for course design.
 * Uses the configured AI_IMAGE_PROVIDER (DALL-E, Stability AI, or Azure).
 */

/**
 * Generate an image based on a text prompt
 */
export async function generateImage(
  prompt: string,
  options?: {
    size?: '1024x1024' | '1792x1024' | '1024x1792';
    style?: 'natural' | 'vivid';
  }
): Promise<GeneratedImage[]> {
  return aiGenerateImage({
    prompt,
    size: options?.size || '1024x1024',
    style: options?.style || 'natural',
  });
}

/**
 * Create one image and return its BYTES — the shared
 * creation-and-delivery core (owner direction, Dec 28, 2026).
 * Every builder that delivers a picture inside a package —
 * Studio platform jobs, the Website Builder's picture pipeline,
 * the Course Builder's hero/thumbnail helpers — captures bytes
 * through here: the provider is asked for the base64 form first
 * (a DALL-E URL expires; bytes in hand do not), falling back to
 * downloading the returned URL immediately. Consumers differ
 * only in where the bytes land and whose ledger records them.
 */
export async function generateImageBytes(
  prompt: string,
  options?: {
    size?: '1024x1024' | '1792x1024' | '1024x1792';
    style?: 'natural' | 'vivid';
  },
): Promise<{ bytes: Buffer; contentType: string }> {
  const images = await aiGenerateImage({
    prompt,
    size: options?.size || '1024x1024',
    style: options?.style || 'natural',
    format: 'b64_json',
  });
  const image = images.find((candidate) => candidate.b64Json || candidate.url);
  if (!image) throw new Error('The image service returned no image.');
  if (image.b64Json) {
    const bytes = Buffer.from(image.b64Json, 'base64');
    if (!bytes.length) throw new Error('The image service returned an empty image.');
    return { bytes, contentType: 'image/png' };
  }
  const response = await fetch(image.url as string);
  if (!response.ok) throw new Error('The created image could not be downloaded.');
  const bytes = Buffer.from(await response.arrayBuffer());
  if (!bytes.length) throw new Error('The created image could not be downloaded.');
  return { bytes, contentType: response.headers.get('content-type')?.split(';')[0] || 'image/png' };
}

/** Generate a course hero/banner image */
export async function generateCourseHero(
  courseName: string,
  category?: string,
): Promise<GeneratedImage[]> {
  const categoryHint = category ? ` in the ${category} field` : '';
  return aiGenerateImage({
    prompt: `Professional, photorealistic hero banner for a workforce training course titled "${courseName}"${categoryHint}. Show diverse students in a modern training environment. Clean, well-lit, corporate training aesthetic. No text overlays.`,
    size: '1792x1024',
    style: 'natural',
  });
}

/** Generate a lesson thumbnail */
export async function generateLessonThumbnail(
  lessonTitle: string,
  courseCategory?: string,
): Promise<GeneratedImage[]> {
  return aiGenerateImage({
    prompt: `Clean, professional thumbnail for a training lesson: "${lessonTitle}". ${courseCategory || 'Workforce development'} context. Modern, minimal style with relevant visual elements. No text.`,
    size: '1024x1024',
    style: 'natural',
  });
}

/** Generate a certificate background */
export async function generateCertificateBackground(
  programName: string,
): Promise<GeneratedImage[]> {
  return aiGenerateImage({
    prompt: `Elegant certificate background for "${programName}" completion. Professional, formal design with subtle decorative borders. Gold and navy color scheme. Leave center blank for text. No text or words.`,
    size: '1792x1024',
    style: 'vivid',
  });
}
