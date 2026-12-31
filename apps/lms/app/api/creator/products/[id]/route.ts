import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getCreatorProfile } from '@/lib/creator';
import { applyRateLimit } from '@/lib/api/withRateLimit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const rateLimited = await applyRateLimit(request, 'api');
  if (rateLimited) return rateLimited;

  const creator = await getCreatorProfile();
  if (!creator || creator.status !== 'approved') {
    return NextResponse.json({ error: 'Creator access required' }, { status: 403 });
  }
  const { id } = await params;

  const supabase = await createClient();
  const { data: existing } = await supabase
    .from('marketplace_products')
    .select('id, creator_id, status')
    .eq('id', id)
    .maybeSingle();
  if (!existing || existing.creator_id !== creator.id) {
    return NextResponse.json({ error: 'Product not found' }, { status: 404 });
  }

  const body = await request.json().catch(() => ({}));
  const title = typeof body?.title === 'string' ? body.title.trim() : '';
  const description = typeof body?.description === 'string' ? body.description.trim() : '';
  const category = typeof body?.category === 'string' ? body.category.trim() : '';
  const fileUrl = typeof body?.file_url === 'string' ? body.file_url.trim() : '';
  const thumbnailUrl = typeof body?.thumbnail_url === 'string' ? body.thumbnail_url.trim() : '';
  const price = Number(body?.price);
  if (!title || !description || !category || !fileUrl || !Number.isFinite(price) || price < 0) {
    return NextResponse.json({ error: 'Title, description, category, file URL and a valid price are required' }, { status: 400 });
  }

  // Any edit to an approved or rejected product goes back through review so
  // the public listing always matches what an admin approved.
  const needsReview = existing.status === 'approved' || existing.status === 'rejected' || body?.submit_for_review !== false;
  const { data, error } = await supabase
    .from('marketplace_products')
    .update({
      title,
      description,
      category,
      file_url: fileUrl,
      thumbnail_url: thumbnailUrl || null,
      price_cents: Math.round(price * 100),
      status: needsReview ? 'pending_review' : existing.status,
      rejection_reason: needsReview ? null : undefined,
      updated_at: new Date().toISOString(),
    })
    .eq('id', id)
    .eq('creator_id', creator.id)
    .select('id, status')
    .single();

  if (error || !data) {
    return NextResponse.json({ error: 'Failed to update product' }, { status: 500 });
  }
  return NextResponse.json({ success: true, product: data });
}
