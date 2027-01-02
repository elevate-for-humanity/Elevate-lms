// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getSignedElevateMediaUrl } from '@/lib/storage/elevate-media-storage';

describe('signed media access', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('signs the encoded object path, lifetime and playback headers with the real S3 client', async () => {
    vi.stubEnv('ELEVATE_MEDIA_PROVIDER', 'backblaze-b2');
    vi.stubEnv('ELEVATE_MEDIA_ENDPOINT', 'https://s3.us-west-004.backblazeb2.com');
    vi.stubEnv('ELEVATE_MEDIA_REGION', 'us-west-004');
    vi.stubEnv('ELEVATE_MEDIA_FORCE_PATH_STYLE', 'false');
    vi.stubEnv('ELEVATE_MEDIA_BUCKET', 'test-media');
    vi.stubEnv('ELEVATE_MEDIA_ACCESS_KEY_ID', 'test-access');
    vi.stubEnv('ELEVATE_MEDIA_SECRET_ACCESS_KEY', 'test-secret');

    const signed = await getSignedElevateMediaUrl('courses/Lesson 1 + #2.mp4', 300, {
      contentType: 'video/mp4',
      contentDisposition: 'inline',
    });
    const url = new URL(signed ?? '');
    expect(url.origin).toBe('https://test-media.s3.us-west-004.backblazeb2.com');
    expect(url.pathname).toBe('/courses/Lesson%201%20%2B%20%232.mp4');
    expect(url.searchParams.get('X-Amz-Expires')).toBe('300');
    expect(url.searchParams.get('X-Amz-Algorithm')).toBe('AWS4-HMAC-SHA256');
    expect(url.searchParams.get('X-Amz-Signature')).toMatch(/^[a-f0-9]{64}$/);
    expect(url.searchParams.get('response-content-type')).toBe('video/mp4');
    expect(url.searchParams.get('response-content-disposition')).toBe('inline');
  });
});
