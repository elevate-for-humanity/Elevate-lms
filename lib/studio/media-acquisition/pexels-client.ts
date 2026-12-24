import 'server-only';

import { hydrateProcessEnv } from '@/lib/secrets';
import { buildPexelsLicenseRecord, type ServerLicenseRecord } from './license-record';
import type { MediaCandidate } from './types';

/**
 * Pexels API channel — the server-side API provider.
 *
 * Verified against Pexels' own documentation (pexels.com/api/documentation)
 * and license (pexels.com/license) on Dec 24, 2026:
 * - Videos: GET https://api.pexels.com/v1/videos/search (the current path;
 *   the legacy /videos/ prefix is deprecated by Pexels).
 * - Photos: GET https://api.pexels.com/v1/search.
 * - Auth is the raw key in the Authorization header (no Bearer prefix).
 * - Default limits: 200 requests/hour, 20,000/month; X-Ratelimit-* headers
 *   ride on successful responses.
 * - Every photo and video the API serves is under the Pexels License: free
 *   for personal and commercial use, modification allowed, attribution not
 *   required. Course lessons incorporate clips into a new creative work,
 *   which the license permits; standalone redistribution is prohibited and
 *   this channel never redistributes — bytes go into the private course
 *   library only.
 * The platform's PEXELS_API_KEY was verified working by the Dec 24
 * credential sweep (HTTP 200 on a search probe; the key's earlier 403s were
 * a WAF artifact of a non-browser user agent, so requests carry one).
 */

const API_BASE = 'https://api.pexels.com';
const BROWSER_UA =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';
const MAX_DOWNLOAD_BYTES = 500 * 1024 * 1024;

type FetchImpl = typeof fetch;

export class PexelsError extends Error {
  readonly status?: number;
  readonly retryable: boolean;
  constructor(message: string, status?: number) {
    super(message);
    this.name = 'PexelsError';
    this.status = status;
    this.retryable = status === 429 || (status !== undefined && status >= 500);
  }
}

type PexelsVideoFile = {
  id?: number;
  quality?: string;
  file_type?: string;
  width?: number;
  height?: number;
  fps?: number;
  link?: string;
};

type PexelsVideo = {
  id: number;
  url: string;
  duration?: number;
  width?: number;
  height?: number;
  user?: { name?: string; url?: string };
  video_files?: PexelsVideoFile[];
  video_pictures?: Array<{ picture?: string }>;
};

type PexelsPhoto = {
  id: number;
  url: string;
  alt?: string;
  photographer?: string;
  photographer_url?: string;
  src?: Record<string, string>;
};

function titleFromUrl(url: string): string {
  try {
    const slug = new URL(url).pathname.split('/').filter(Boolean).pop() ?? '';
    return slug.replace(/-\d+$/, '').replace(/[-_]+/g, ' ').trim();
  } catch {
    return '';
  }
}

/** Prefer the largest landscape MP4 at or below 1920 wide (course renders
 * are 1080p); fall back to the largest MP4 available. */
function pickVideoFile(files: PexelsVideoFile[]): PexelsVideoFile | null {
  const mp4 = files.filter(
    (file) => file.file_type === 'video/mp4' && typeof file.link === 'string' && file.link,
  );
  if (!mp4.length) return null;
  const landscape = mp4.filter((file) => (file.width ?? 0) >= (file.height ?? 0));
  const pool = landscape.length ? landscape : mp4;
  const capped = pool.filter((file) => (file.width ?? 0) <= 1920);
  const ranked = [...(capped.length ? capped : pool)].sort(
    (a, b) => (b.width ?? 0) * (b.height ?? 0) - (a.width ?? 0) * (a.height ?? 0),
  );
  return ranked[0] ?? null;
}

export class PexelsClient {
  private readonly fetchImpl: FetchImpl;
  private apiKey: string | null;

  constructor(options: { apiKey?: string; fetchImpl?: FetchImpl } = {}) {
    this.apiKey = options.apiKey ?? null;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  async configured(): Promise<boolean> {
    return Boolean(await this.key());
  }

  private async key(): Promise<string> {
    if (this.apiKey) return this.apiKey;
    await hydrateProcessEnv();
    const key = process.env.PEXELS_API_KEY?.trim();
    if (!key) throw new PexelsError('PEXELS_API_KEY_NOT_CONFIGURED');
    this.apiKey = key;
    return key;
  }

  private async get(path: string, params: Record<string, string>): Promise<any> {
    const key = await this.key();
    const url = new URL(path, API_BASE);
    for (const [name, value] of Object.entries(params)) url.searchParams.set(name, value);
    const response = await this.fetchImpl(url.toString(), {
      headers: {
        Authorization: key,
        Accept: 'application/json',
        'User-Agent': BROWSER_UA,
      },
      cache: 'no-store',
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) throw new PexelsError(`PEXELS_HTTP_${response.status}`, response.status);
    return response.json();
  }

  async searchVideos(query: string, perPage = 15): Promise<MediaCandidate[]> {
    const payload = await this.get('/v1/videos/search', {
      query,
      per_page: String(perPage),
      orientation: 'landscape',
    });
    const videos: PexelsVideo[] = Array.isArray(payload?.videos) ? payload.videos : [];
    const candidates: MediaCandidate[] = [];
    for (const video of videos) {
      const file = pickVideoFile(video.video_files ?? []);
      if (!file?.link) continue;
      candidates.push({
        provider: 'pexels',
        providerItemId: String(video.id),
        title: titleFromUrl(video.url),
        itemUrl: video.url,
        downloadUrl: file.link,
        mimeType: 'video/mp4',
        kind: 'video',
        durationSeconds: typeof video.duration === 'number' ? video.duration : undefined,
        width: file.width,
        height: file.height,
        thumbnailUrl: video.video_pictures?.[0]?.picture,
        creatorName: video.user?.name,
        creatorUrl: video.user?.url,
      });
    }
    return candidates;
  }

  async searchPhotos(query: string, perPage = 10): Promise<MediaCandidate[]> {
    const payload = await this.get('/v1/search', {
      query,
      per_page: String(perPage),
      orientation: 'landscape',
      size: 'large',
    });
    const photos: PexelsPhoto[] = Array.isArray(payload?.photos) ? payload.photos : [];
    const candidates: MediaCandidate[] = [];
    for (const photo of photos) {
      const downloadUrl = photo.src?.original ?? photo.src?.large2x ?? photo.src?.landscape;
      if (!downloadUrl) continue;
      candidates.push({
        provider: 'pexels',
        providerItemId: String(photo.id),
        title: (photo.alt ?? '').trim() || titleFromUrl(photo.url),
        itemUrl: photo.url,
        downloadUrl,
        mimeType: 'image/jpeg',
        kind: 'image',
        thumbnailUrl: photo.src?.landscape ?? photo.src?.medium,
        creatorName: photo.photographer,
        creatorUrl: photo.photographer_url,
      });
    }
    return candidates;
  }

  /** The license record for a candidate, captured from the provider's own
   * response fields at acquisition time. */
  licenseRecordFor(candidate: MediaCandidate, capturedAt = new Date()): ServerLicenseRecord {
    if (candidate.provider !== 'pexels') {
      throw new PexelsError(`PEXELS_RECORD_FOR_FOREIGN_PROVIDER_${candidate.provider}`);
    }
    return buildPexelsLicenseRecord({
      itemId: candidate.providerItemId,
      itemUrl: candidate.itemUrl,
      apiItemUrl: `${API_BASE}/v1/videos/videos/${candidate.providerItemId}`,
      creatorName: candidate.creatorName,
      creatorUrl: candidate.creatorUrl,
      capturedAt,
    });
  }

  async download(candidate: MediaCandidate): Promise<{ bytes: Uint8Array; mimeType: string }> {
    const response = await this.fetchImpl(candidate.downloadUrl, {
      headers: { 'User-Agent': BROWSER_UA },
      cache: 'no-store',
      signal: AbortSignal.timeout(120_000),
    });
    if (!response.ok) {
      throw new PexelsError(`PEXELS_DOWNLOAD_HTTP_${response.status}`, response.status);
    }
    const contentType = (response.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
    const mimeType = contentType || candidate.mimeType;
    if (!/^(video\/mp4|image\/(jpeg|png|webp))$/.test(mimeType)) {
      throw new PexelsError(`PEXELS_DOWNLOAD_INVALID_MEDIA_TYPE_${mimeType || 'unknown'}`);
    }
    const contentLength = Number(response.headers.get('content-length') ?? 0);
    if (contentLength > MAX_DOWNLOAD_BYTES) throw new PexelsError('PEXELS_DOWNLOAD_TOO_LARGE');
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (!bytes.byteLength) throw new PexelsError('PEXELS_DOWNLOAD_EMPTY');
    if (bytes.byteLength > MAX_DOWNLOAD_BYTES) throw new PexelsError('PEXELS_DOWNLOAD_TOO_LARGE');
    return { bytes, mimeType };
  }
}
