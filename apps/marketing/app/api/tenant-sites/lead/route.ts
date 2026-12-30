// pre-auth-registry: exempt - Public tenant contact form intentionally captures anonymous leads before account creation; rows are website-owned and do not require user reconciliation.
import { parseHourlyRate, money } from '@/lib/cleaning/pricing';
import { NextRequest, NextResponse } from 'next/server';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { requireAdminClient } from '@/lib/supabase/admin';
import { resolvePublishedTenantFromRequest } from '@/lib/tenant/resolve-public-tenant';
import { notifyTenantSiteLead } from '@/lib/hub-operator/notifications';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function clean(value: unknown, max: number) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

export async function POST(request: NextRequest) {
  const limited = await applyRateLimit(request, 'api');
  if (limited) return limited;

  const tenant = await resolvePublishedTenantFromRequest(request);
  if (!tenant) return NextResponse.json({ error: 'Published website not found' }, { status: 404 });

  const body = await request.json().catch(() => ({}));
  const name = clean(body.name, 160);
  const email = clean(body.email, 240).toLowerCase();
  const phone = clean(body.phone, 80);
  const requestedRate = body.providerHourlyRate === undefined ? undefined : clean(body.providerHourlyRate, 16);
  const rateCents = requestedRate === undefined ? null : parseHourlyRate(requestedRate);
  if (requestedRate !== undefined && rateCents === null) {
    return NextResponse.json({ error: 'Choose an hourly rate from $15 to $200.' }, { status: 400 });
  }
  const rawMessage = clean(body.message, 4000);
  const message = rateCents === null ? rawMessage : `Requested business pay per cleaner-hour: ${money(rateCents)} USD\n\n${rawMessage}`;
  const path = clean(body.path, 500) || '/contact';

  if (!name || !email || !rawMessage) {
    return NextResponse.json({ error: 'Name, email, and message are required' }, { status: 400 });
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return NextResponse.json({ error: 'Enter a valid email address' }, { status: 400 });
  }

  const db = await requireAdminClient();

  // The platform lead table is ALWAYS the system of record: the tenant's
  // own backend (analytics/inquiries) reads tenant_site_leads. Previously a
  // tenant with an externalBackend configured (Legacy 83's pilot backend)
  // had its leads forwarded there INSTEAD, so lead_submitted events accrued
  // while tenant_site_leads stayed empty (Dec 30, 2026 resolution lane A).
  const { error } = await db.from('tenant_site_leads').insert({
    website_id: tenant.websiteId,
    user_id: tenant.ownerUserId,
    name,
    email,
    phone: phone || null,
    message,
    source_path: path,
    source_host: tenant.host,
    status: 'new',
  });
  if (error) return NextResponse.json({ error: 'Could not send message' }, { status: 500 });
  const { data: site } = await db
    .from('user_websites')
    .select('site_name')
    .eq('id', tenant.websiteId)
    .maybeSingle();
  await notifyTenantSiteLead(db, {
    websiteId: tenant.websiteId,
    ownerUserId: tenant.ownerUserId,
    siteName: site?.site_name ?? null,
    leadName: name,
    leadEmail: email,
    sourcePath: path,
  });

  if (tenant.externalBackend) {
    // Secondary mirror only — a failure here must never lose the lead that
    // was just recorded in the tenant's own backend above.
    await fetch(`${tenant.externalBackend.url}/rest/v1/contact_submissions`, {
      method: 'POST',
      headers: {
        apikey: tenant.externalBackend.publishableKey,
        Authorization: `Bearer ${tenant.externalBackend.publishableKey}`,
        'Content-Type': 'application/json',
        Prefer: 'return=minimal',
      },
      body: JSON.stringify({
        name,
        email,
        phone: phone || null,
        message,
        source: 'website',
        status: 'new',
      }),
      cache: 'no-store',
    }).catch(() => null);
  }

  await db.from('tenant_site_events').insert({
    website_id: tenant.websiteId,
    event_name: 'lead_submitted',
    path,
    source_host: tenant.host,
    metadata: { hasPhone: Boolean(phone) },
  });

  return NextResponse.json({ success: true });
}
