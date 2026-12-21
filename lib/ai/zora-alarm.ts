import 'server-only';
import { logger } from '@/lib/logger';

/**
 * ZORA = compliance. Her signed verdicts need ZORA_VERIFICATION_SECRET.
 * Before this, a missing secret silently skipped verification in the
 * task runner and certification refused with no alarm — ZORA could be
 * dead forever and nothing said so. Now: loud log + one durable admin
 * notification per day (idempotent), and the drain route reports it.
 * Provisioning the secret itself is an owner/secrets-store action; this
 * code never invents or prints a value.
 */
export type ZoraSecretStatus = { configured: boolean; alarm: string | null };

export function zoraSecretStatus(secret: string | undefined | null): ZoraSecretStatus {
  const configured = Boolean(secret?.trim());
  return {
    configured,
    alarm: configured
      ? null
      : 'ZORA_VERIFICATION_SECRET_MISSING: ZORA cannot sign compliance verdicts until the secret is provisioned in the secrets store.',
  };
}

export async function checkZoraSecret(
  db: { from: (table: string) => any } | null,
  now: Date = new Date(),
): Promise<ZoraSecretStatus> {
  const { getSecret } = await import('@/lib/secrets');
  const secret = await getSecret('ZORA_VERIFICATION_SECRET').catch(() => undefined);
  const status = zoraSecretStatus(secret);
  if (!status.configured) {
    logger.error('[ZORA] verification secret missing — compliance verdicts cannot be signed');
    if (db) {
      const day = now.toISOString().slice(0, 10);
      const { error } = await db.from('notifications').upsert(
        {
          type: 'zora_secret_missing',
          title: 'ZORA compliance signing is down',
          message:
            'ZORA_VERIFICATION_SECRET is not provisioned, so ZORA cannot sign compliance verdicts. Provision it in the secrets store; verdicts resume automatically.',
          metadata: { agent: 'ZORA', role: 'COMPLIANCE', day },
          idempotency_key: `zora-secret-missing:${day}`,
        },
        { onConflict: 'idempotency_key', ignoreDuplicates: true },
      );
      if (error) logger.error('[ZORA] failed to record secret-missing alarm', error);
    }
  }
  return status;
}
