// GET /api/cron/compliance-expiration
// Runs weekly (Northflank cron or pg_cron fallback).
// Finds provider_compliance_artifacts expiring within 30 days.
// Queues compliance_expiring notification to provider contact + admin alert.
// Protected by CRON_SECRET.

import { NextResponse } from 'next/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { logger } from '@/lib/logger';
import { hydrateProcessEnv } from '@/lib/secrets';
import { PLATFORM_DEFAULTS } from '@/lib/config/platform-config';
import { produceZoraComplianceTasks, type ZoraProducerSummary } from '@/lib/ai/zora-producer';

export const runtime = 'nodejs';
export const maxDuration = 60;
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  await hydrateProcessEnv();
  const authHeader = request.headers.get('authorization');
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const db = await requireAdminClient();
  const now = new Date();

  // ZORA producer (Dec 23, 2026): expiring/expired compliance work
  // becomes ZORA tasks as a matter of course — this route is one of
  // her standing triggers (the ai-lanes-drain tick is the other).
  // A producer failure is reported, never fatal to notifications.
  let zoraProducer: ZoraProducerSummary | { error: string } | null = null;
  try {
    zoraProducer = await produceZoraComplianceTasks(db, { now });
  } catch (error) {
    logger.error('compliance-expiration cron: ZORA producer failed', error);
    zoraProducer = { error: error instanceof Error ? error.message : 'zora_producer_failed' };
  }

  const in30 = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];

  const { data: expiring, error } = await db
    .from('provider_compliance_artifacts')
    .select('id, tenant_id, label, artifact_type, expires_at')
    .lte('expires_at', in30)
    .gte('expires_at', now.toISOString().split('T')[0]);

  if (error) {
    logger.error('compliance-expiration cron: query failed', error);
    return NextResponse.json({ error: 'Query failed' }, { status: 500 });
  }
  if (!expiring?.length) return NextResponse.json({ queued: 0, message: 'No expiring artifacts', zoraProducer });

  const byTenant = expiring.reduce<Record<string, typeof expiring>>((acc, artifact) => {
    if (!acc[artifact.tenant_id]) acc[artifact.tenant_id] = [];
    acc[artifact.tenant_id].push(artifact);
    return acc;
  }, {});

  let queued = 0;
  for (const [tenantId, artifacts] of Object.entries(byTenant)) {
    const { data: contact } = await db
      .from('profiles')
      .select('email, full_name')
      .eq('tenant_id', tenantId)
      .eq('role', 'provider_admin')
      .limit(1)
      .maybeSingle();
    if (!contact?.email) continue;

    const { data: tenant } = await db.from('tenants').select('name').eq('id', tenantId).maybeSingle();

    for (const artifact of artifacts) {
      const daysLeft = Math.ceil((new Date(artifact.expires_at).getTime() - now.getTime()) / 86400000);
      const { error: queueError } = await db.from('notification_outbox').insert({
        to_email: contact.email,
        template_key: 'compliance_expiring',
        template_data: {
          contact_name: contact.full_name ?? contact.email,
          org_name: tenant?.name ?? tenantId,
          artifact_label: artifact.label,
          artifact_type: artifact.artifact_type,
          expires_at: artifact.expires_at,
          days_until_expiry: daysLeft,
          portal_link: `${process.env.NEXT_PUBLIC_SITE_URL ?? PLATFORM_DEFAULTS.siteUrl}/provider/compliance`,
        },
        status: 'queued',
        scheduled_for: now.toISOString(),
      });
      if (queueError) {
        logger.warn('Failed to queue compliance_expiring notification', { tenantId, artifactId: artifact.id, error: queueError.message });
        continue;
      }
      queued++;
    }
  }

  logger.info(`compliance-expiration cron: queued ${queued} notifications for ${Object.keys(byTenant).length} tenants`);
  return NextResponse.json({ queued, tenants: Object.keys(byTenant).length, artifacts: expiring.length, zoraProducer });
}
