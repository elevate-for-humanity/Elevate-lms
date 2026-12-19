import { NextRequest, NextResponse } from 'next/server';
import { apiRequireAdmin } from '@/lib/admin/guards';
import { requireAdminClient } from '@/lib/supabase/admin';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { PAGE_STATUSES as STATUSES, mapWebsitePage as mapPage } from '@/lib/admin/page-builder-pages';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const rateLimited = await applyRateLimit(request, 'api');
  if (rateLimited) return rateLimited;
  const auth = await apiRequireAdmin(request);
  if (auth.error) return auth.error;
  const db = await requireAdminClient();
  const { data, error } = await db.from('website_pages').select('*').order('updated_at', { ascending: false });
  if (error) return NextResponse.json({ error: 'Failed to load pages' }, { status: 500 });
  return NextResponse.json((data ?? []).map(mapPage));
}

export async function POST(request: NextRequest) {
  const rateLimited = await applyRateLimit(request, 'api');
  if (rateLimited) return rateLimited;
  const auth = await apiRequireAdmin(request);
  if (auth.error) return auth.error;
  const body = await request.json().catch(() => ({}));
  const slug = String(body.slug ?? '').trim().replace(/^\//, '');
  if (!/^[a-z0-9][a-z0-9-/]*$/.test(slug)) return NextResponse.json({ error: 'A valid slug is required' }, { status: 400 });
  const status = STATUSES.includes(body.status) ? body.status : 'draft';
  const db = await requireAdminClient();
  const { data, error } = await db.from('website_pages').insert({
    route: `/${slug}`,
    title: body.title || slug,
    headline: body.title || slug,
    summary: body.meta_desc || '',
    status,
    meta_title: body.meta_title ?? null,
    meta_desc: body.meta_desc ?? null,
  }).select('*').single();
  if (error) return NextResponse.json({ error: error.code === '23505' ? 'A page with that slug already exists' : 'Failed to create page' }, { status: error.code === '23505' ? 409 : 500 });
  return NextResponse.json(mapPage(data), { status: 201 });
}
