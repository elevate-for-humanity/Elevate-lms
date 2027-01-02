import { WEBSITE_SPEAKERS } from '@/lib/website-builder/design-choices';

/**
 * Raised when this deployment has no Google speech credential at all (no
 * attached Cloud Run identity and no API key). That is a deployment state,
 * not a provider failure: callers answer it with a graceful availability
 * response instead of reporting a transient outage.
 */
export class GoogleSpeechNotConfiguredError extends Error {
  constructor() {
    super('Google Cloud speech is not configured');
    this.name = 'GoogleSpeechNotConfiguredError';
  }
}

/** Cloud Run uses its attached service identity; local runtimes may use an API key. */
export async function generateGoogleNaturalVoice(text: string, speaker = 'warm'): Promise<ArrayBuffer> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (process.env.K_SERVICE) {
    const metadata = await fetch('http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token', {
      headers: { 'Metadata-Flavor': 'Google' },
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(3000),
    });
    if (!metadata.ok || metadata.headers.get('Metadata-Flavor') !== 'Google')
      throw new Error('Google Cloud speech service identity is unavailable');
    const token = await metadata.json();
    if (typeof token.access_token !== 'string' || !token.access_token)
      throw new Error('Google Cloud speech service identity returned no token');
    headers.Authorization = `Bearer ${token.access_token}`;
  } else {
    const key = process.env.GOOGLE_CLOUD_API_KEY?.trim();
    if (!key) throw new GoogleSpeechNotConfiguredError();
    headers['x-goog-api-key'] = key;
  }
  const voiceName = WEBSITE_SPEAKERS.find(item => item.id === speaker)?.providerVoice || 'en-US-Neural2-F';
  const started = Date.now();
  const response = await fetch('https://texttospeech.googleapis.com/v1/text:synthesize', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      input: { text },
      voice: { languageCode: 'en-US', name: voiceName },
      audioConfig: { audioEncoding: 'MP3', speakingRate: 1 },
    }),
    signal: AbortSignal.timeout(12000),
  });
  if (!response.ok) {
    // Keep Google's machine-readable reason, without logging credentials or input text.
    const failure = await response.json().catch(() => null);
    const details = Array.isArray(failure?.error?.details) ? failure.error.details : [];
    const reason = details.find((detail: { reason?: unknown }) => typeof detail.reason === 'string')?.reason;
    const safeReason = typeof reason === 'string' && /^[A-Z_]{1,80}$/.test(reason)
      ? reason
      : typeof failure?.error?.status === 'string' && /^[A-Z_]{1,80}$/.test(failure.error.status)
        ? failure.error.status
        : 'UNKNOWN';
    throw new Error(`Google Cloud speech returned HTTP ${response.status} (${safeReason})`);
  }
  const body = await response.json();
  if (typeof body.audioContent !== 'string' || !body.audioContent)
    throw new Error('Google Cloud speech returned no audio');
  const audio = Uint8Array.from(Buffer.from(body.audioContent, 'base64'));
  if (!audio.length) throw new Error('Google Cloud speech returned empty audio');
  // Owner-side provider-cost row (Dec 29, 2026 — quota blindspot
  // build): Google bills speech synthesis per character; the media
  // rate card prices Neural2 voices at the published per-character
  // rate. This function runs only on a cache miss (callers serve
  // repeats from storage), so each row is one real billed synthesis.
  // Best-effort: metering never fails a voice.
  try {
    const [{ recordMediaUsage, paidArtifactFingerprint }, { requireAdminClient }] =
      await Promise.all([
        import('./paid-inference-gateway'),
        import('@/lib/supabase/admin'),
      ]);
    const db = await requireAdminClient();
    await recordMediaUsage(db, {
      scopeKey: 'voice-synthesis',
      artifactFingerprint: paidArtifactFingerprint({
        operation: 'voice.google-tts',
        provider: 'google',
        model: voiceName,
        completedAt: new Date().toISOString(),
      }),
      provider: 'google',
      model: voiceName,
      operation: 'voice.google-tts',
      units: text.length,
      latencyMs: Date.now() - started,
    });
  } catch {
    // Metering is bookkeeping only.
  }
  return audio.buffer;
}
