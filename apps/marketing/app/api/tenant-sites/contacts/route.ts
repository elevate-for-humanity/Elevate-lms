import { NextResponse, type NextRequest } from 'next/server';
import { requireWebsiteManager } from '@/lib/websites/require-website-manager';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const CONTACT_COLUMNS = 'id, website_id, name, email, phone, company, notes, origin, origin_detail, source_lead_id, created_at, updated_at';

function clean(value: unknown, max: number) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

async function findContactByEmail(admin: any, websiteId: string, email: string) {
  const { data } = await admin
    .from('tenant_site_contacts')
    .select(CONTACT_COLUMNS)
    .eq('website_id', websiteId)
    .eq('email', email)
    .maybeSingle();
  return data || null;
}

async function insertContact(admin: any, row: Record<string, unknown>) {
  const { data, error } = await admin
    .from('tenant_site_contacts')
    .insert(row)
    .select(CONTACT_COLUMNS)
    .maybeSingle();
  if (!error && data) return { contact: data, deduped: false };
  // The (website_id, lower(email)) unique index is the backstop: if a
  // concurrent write won the race, the contact exists — return it as a
  // dedupe rather than surfacing a raw constraint error to the owner.
  if (error && (error.code === '23505' || /duplicate|unique/i.test(error.message || '')) && row.email) {
    const existing = await findContactByEmail(admin, String(row.website_id), String(row.email));
    if (existing) return { contact: existing, deduped: true };
  }
  return { error };
}

/** List the contacts of the caller's own website, newest first. */
export async function GET(request: NextRequest) {
  const websiteId = request.nextUrl.searchParams.get('websiteId') || '';
  if (!websiteId) return NextResponse.json({ error: 'websiteId is required' }, { status: 400 });
  const gate = await requireWebsiteManager(websiteId);
  if ('error' in gate) return gate.error;
  const admin = gate.admin;

  const limitRaw = Number(request.nextUrl.searchParams.get('limit') || 200);
  const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(Math.trunc(limitRaw), 1), 500) : 200;
  const q = clean(request.nextUrl.searchParams.get('q'), 120).toLowerCase();

  let query = admin
    .from('tenant_site_contacts')
    .select(CONTACT_COLUMNS)
    .eq('website_id', websiteId)
    .order('created_at', { ascending: false })
    .limit(limit);
  if (q) {
    const like = `%${q.replace(/[%_]/g, '')}%`;
    query = query.or(`name.ilike.${like},email.ilike.${like},company.ilike.${like}`);
  }
  const { data, error } = await query;
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ contacts: data || [] });
}

/**
 * Add a contact to the caller's own website, two ways:
 * - by hand: { websiteId, name, email?, phone?, company?, notes? }
 *   lands with origin 'manual';
 * - promote an inquiry: { websiteId, leadId } copies that website's own
 *   tenant_site_leads row into a contact with origin 'website'.
 * Both dedupe on (website, email): an existing contact is returned with
 * deduped: true instead of creating a second copy.
 */
export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => ({}));
  const websiteId = typeof body.websiteId === 'string' ? body.websiteId : '';
  if (!websiteId) return NextResponse.json({ error: 'websiteId is required' }, { status: 400 });
  const gate = await requireWebsiteManager(websiteId);
  if ('error' in gate) return gate.error;
  const admin = gate.admin;

  const leadId = typeof body.leadId === 'string' ? body.leadId : '';
  if (leadId) {
    const { data: lead, error: leadError } = await admin
      .from('tenant_site_leads')
      .select('id, name, email, phone, source_path')
      .eq('id', leadId)
      .eq('website_id', websiteId)
      .maybeSingle();
    if (leadError) return NextResponse.json({ error: leadError.message }, { status: 500 });
    if (!lead) return NextResponse.json({ error: 'Inquiry not found' }, { status: 404 });
    const email = clean(lead.email, 240).toLowerCase();
    if (email) {
      const existing = await findContactByEmail(admin, websiteId, email);
      if (existing) return NextResponse.json({ ok: true, contact: existing, deduped: true });
    }
    const result = await insertContact(admin, {
      website_id: websiteId,
      name: clean(lead.name, 160) || 'Website visitor',
      email: email || null,
      phone: clean(lead.phone, 80) || null,
      origin: 'website',
      origin_detail: lead.source_path || null,
      source_lead_id: lead.id,
    });
    if ('error' in result) return NextResponse.json({ error: result.error.message }, { status: 500 });
    return NextResponse.json({ ok: true, contact: result.contact, deduped: result.deduped });
  }

  const name = clean(body.name, 160);
  const email = clean(body.email, 240).toLowerCase();
  const phone = clean(body.phone, 80);
  if (!name) return NextResponse.json({ error: 'A name is required' }, { status: 400 });
  if (!email && !phone) {
    return NextResponse.json({ error: 'Give an email or a phone number so the contact is reachable' }, { status: 400 });
  }
  if (email && !EMAIL_RE.test(email)) {
    return NextResponse.json({ error: 'Enter a valid email address' }, { status: 400 });
  }
  if (email) {
    const existing = await findContactByEmail(admin, websiteId, email);
    if (existing) return NextResponse.json({ ok: true, contact: existing, deduped: true });
  }
  const result = await insertContact(admin, {
    website_id: websiteId,
    name,
    email: email || null,
    phone: phone || null,
    company: clean(body.company, 160) || null,
    notes: clean(body.notes, 2000) || null,
    origin: 'manual',
  });
  if ('error' in result) return NextResponse.json({ error: result.error.message }, { status: 500 });
  return NextResponse.json({ ok: true, contact: result.contact, deduped: result.deduped });
}
