import { NextRequest, NextResponse } from 'next/server';
import { apiRequireAdmin } from '@/lib/admin/guards';
import { requireAdminClient } from '@/lib/supabase/admin';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { mapWebsitePage as mapPage } from '@/lib/admin/page-builder-pages';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const STATUSES = ['draft', 'published', 'archived'] as const;
type Ctx = { params: Promise<{ id: string }> };

export async function PUT(request: NextRequest, { params }: Ctx) {
  const rateLimited = await applyRateLimit(request, 'api');
  if (rateLimited) return rateLimited;
  const auth = await apiRequireAdmin(request);
  if (auth.error) return auth.error;
  const { id } = await params;
  const body = await request.json().catch(() => ({}));
  const slug = String(body.slug ?? '').trim().replace(/^\//, '');
  if (!/^[a-z0-9][a-z0-9-/]*$/.test(slug)) return NextResponse.json({ error: 'A valid slug is required' }, { status: 400 });
  const db = await requireAdminClient();
  const { data, error } = await db.from('website_pages').update({
    route: `/${slug}`,
    title: body.title || slug,
    status: STATUSES.includes(body.status) ? body.status : 'draft',
    meta_title: body.meta_title ?? null,
    meta_desc: body.meta_desc ?? null,
    updated_at: new Date().toISOString(),
  }).eq('id', id).select('*').maybeSingle();
  if (error) return NextResponse.json({ error: error.code === '23505' ? 'A page with that slug already exists' : 'Failed to update page' }, { status: error.code === '23505' ? 409 : 500 });
  if (!data) return NextResponse.json({ error: 'Page not found' }, { status: 404 });
  return NextResponse.json(mapPage(data));
}

export async function DELETE(request: NextRequest, { params }: Ctx) {
  const rateLimited = await applyRateLimit(request, 'api');
  if (rateLimited) return rateLimited;
  const auth = await apiRequireAdmin(request);
  if (auth.error) return auth.error;
  const { id } = await params;
  const db = await requireAdminClient();
  const { error, count } = await db.from('website_pages').delete({ count: 'exact' }).eq('id', id);
  if (error) return NextResponse.json({ error: 'Failed to delete page' }, { status: 500 });
  if (!count) return NextResponse.json({ error: 'Page not found' }, { status: 404 });
  return NextResponse.json({ success: true });
}
