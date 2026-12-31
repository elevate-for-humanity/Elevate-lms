export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { createTalk, pollTalkResult } from '@/lib/d-id/generate-talk';
import { ensurePaidInferenceContext } from '@/lib/ai/paid-inference-context';
import { logger } from '@/lib/logger';
import { withApiAudit } from '@/lib/audit/withApiAudit';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { PLATFORM_DEFAULTS } from '@/lib/config/platform-config';
import { getVerifiedUser } from '@/lib/auth/resolve-session';

/**
 * POST /api/admin/generate-avatar-video
 *
 * Generates a D-ID talking-head video from Elizabeth Greene's headshot
 * and audio file(s). Supports two modes:
 *
 * Single file:
 *   { "audioUrl": "https://…/audio/orientation-full.mp3" }
 *
 * Chunked (if D-ID rejects long audio):
 *   { "audioUrls": [
 *       "https://…/audio/orientation-parts/part-000.mp3",
 *       "https://…/audio/orientation-parts/part-001.mp3",
 *       ...
 *     ]
 *   }
 *
 * Returns result_url(s) for the generated MP4(s).
 * For chunked mode, concatenate the MP4s with ffmpeg:
 *   ffmpeg -f concat -safe 0 -i concat.txt -c copy orientation-guide.mp4
 */
/**
 * Gated by AVATAR_GEN_ENABLED in platform_secrets (scope='runtime').
 * Owner ruling Dec 30, 2026: avatar generation is LIVE — the flag is set
 * to 'true' in the vault and this route hydrates it (plus DID_API_KEY)
 * from the vault before reading either.
 *
 *   AVATAR_GEN_ENABLED=true  → endpoint active
 *   AVATAR_GEN_ENABLED unset → 404
 */

async function _POST(req: NextRequest) {
  const rateLimited = await applyRateLimit(req, 'strict');
  if (rateLimited) return rateLimited;

  const { hydrateProcessEnv } = await import('@/lib/secrets');
  await hydrateProcessEnv();

  if (process.env.AVATAR_GEN_ENABLED !== 'true') {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

  try {
    const supabase = await createClient();
    const db = await requireAdminClient();

    const verifiedSession = await getVerifiedUser(supabase);
    if (verifiedSession.status === 'verification_unavailable') {
      return NextResponse.json(
        {
          error: 'AUTH_PROVIDER_UNAVAILABLE',
          message: 'Authentication verification is temporarily unavailable. Retry shortly.',
        },
        { status: 503, headers: { 'Retry-After': '30' } },
      );
    }
    const user = verifiedSession.user;
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { data: profile } = await db
      .from('profiles')
      .select('role')
      .eq('id', user.id)
      .maybeSingle();

    if (!profile || !['admin'].includes(profile.role)) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const body = await req.json();
    const { audioUrl, audioUrls } = body;

    // Validate input — exactly one of audioUrl or audioUrls
    if (!audioUrl && (!audioUrls || !Array.isArray(audioUrls) || audioUrls.length === 0)) {
      return NextResponse.json(
        { error: 'Provide either audioUrl (single file) or audioUrls (array of chunks)' },
        { status: 400 },
      );
    }

    // Strict domain whitelist — hardcoded, not config-driven
    const allowedOrigins = new Set([
      PLATFORM_DEFAULTS.siteUrl,
      'https://elevateforhumanity.org',
    ]);
    const urlsToCheck = audioUrl ? [audioUrl] : audioUrls;
    for (const url of urlsToCheck) {
      try {
        const origin = new URL(url).origin;
        if (!allowedOrigins.has(origin)) {
          return NextResponse.json(
            { error: `Audio URL must be from ${PLATFORM_DEFAULTS.canonicalDomain}, got: ${origin}` },
            { status: 400 },
          );
        }
      } catch {
        return NextResponse.json({ error: `Invalid URL: ${url}` }, { status: 400 });
      }
    }
    const photoUrl = `${PLATFORM_DEFAULTS.siteUrl}/images/team/elizabeth-greene-headshot.webp`;

    // Single file mode
    if (audioUrl) {
      const { talk, result } = await ensurePaidInferenceContext('avatar-video', async () => {
        const talk = await createTalk({ photoUrl, audioUrl });
        const result = await pollTalkResult(talk.id, 60, 5000);
        return { talk, result };
      });

      await db.from('audit_logs').insert({
        actor_id: user.id,
        actor_role: profile.role,
        action: 'generate_avatar_video',
        resource_type: 'avatar_video',
        resource_id: talk.id,
        after_state: { talk_id: talk.id, audio_url: audioUrl, result_url: result.result_url },
      });

      return NextResponse.json({
        mode: 'single',
        talkId: talk.id,
        status: result.status,
        resultUrl: result.result_url,
        next: 'Download MP4 → replace public/videos/avatars/orientation-guide.mp4',
      });
    }

    // Chunked mode — generate one talk per audio chunk
    const results: Array<{
      part: number;
      talkId: string;
      status: string;
      resultUrl?: string;
      error?: string;
    }> = [];

    for (let i = 0; i < audioUrls.length; i++) {
      try {
        const { talk, result } = await ensurePaidInferenceContext('avatar-video', async () => {
          const talk = await createTalk({ photoUrl, audioUrl: audioUrls[i] });
          const result = await pollTalkResult(talk.id, 60, 5000);
          return { talk, result };
        });
        results.push({
          part: i,
          talkId: talk.id,
          status: result.status,
          resultUrl: result.result_url,
        });
      } catch (err) {
        results.push({
          part: i,
          talkId: '',
          status: 'error',
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    await db.from('audit_logs').insert({
      actor_id: user.id,
      actor_role: profile.role,
      action: 'generate_avatar_video_batch',
      resource_type: 'avatar_video',
      resource_id: `batch-${Date.now()}`,
      after_state: { parts: results.length, results },
    });

    // Build concat instructions
    const successParts = results.filter((r) => r.resultUrl);
    const concatInstructions =
      successParts.length > 1
        ? [
            'Download all MP4s, then concatenate:',
            "1. Create concat.txt with lines: file 'part-000.mp4' etc.",
            '2. ffmpeg -f concat -safe 0 -i concat.txt -c copy orientation-guide.mp4',
            '3. Replace public/videos/avatars/orientation-guide.mp4',
          ]
        : ['Download the single MP4 → replace public/videos/avatars/orientation-guide.mp4'];

    return NextResponse.json({
      mode: 'chunked',
      totalParts: audioUrls.length,
      succeeded: successParts.length,
      failed: results.filter((r) => r.status === 'error').length,
      results,
      next: concatInstructions,
    });
  } catch (error) {
    logger.error('Avatar video generation failed', error instanceof Error ? error : undefined);
    return NextResponse.json({ error: 'Generation failed' }, { status: 500 });
  }
}

export const POST = withApiAudit('/api/admin/generate-avatar-video', _POST);
