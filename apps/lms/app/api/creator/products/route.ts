import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getCreatorProfile } from '@/lib/creator';
import { applyRateLimit } from '@/lib/api/withRateLimit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function parseProductBody(body: any) {
  const title = typeof body?.title === 'string' ? body.title.trim() : '';
  const description = typeof body?.description === 'string' ? body.description.trim() : '';
  const category = typeof body?.category === 'string' ? body.category.trim() : '';
  const fileUrl = typeof body?.file_url === 'string' ? body.file_url.trim() : '';
  const thumbnailUrl = typeof body?.thumbnail_url === 'string' ? body.thumbnail_url.trim() : '';
  const price = Number(body?.price);
  const submitForReview = body?.submit_for_review !== false;
  if (!title) return { error: 'Title is required' } as const;
  if (!description) return { error: 'Description is required' } as const;
  if (!category) return { error: 'Category is required' } as const;
  if (!fileUrl) return { error: 'A file URL for the deliverable is required' } as const;
  if (!Number.isFinite(price) || price < 0) return { error: 'A valid price is required' } as const;
  return {
    values: {
      title,
      description,
      category,
      file_url: fileUrl,
      thumbnail_url: thumbnailUrl || null,
      price_cents: Math.round(price * 100),
      status: submitForReview ? 'pending_review' : 'draft',
    },
  } as const;
}

export async function POST(request: NextRequest) {
  const rateLimited = await applyRateLimit(request, 'api');
  if (rateLimited) return rateLimited;

  const creator = await getCreatorProfile();
  if (!creator || creator.status !== 'approved') {
    return NextResponse.json({ error: 'Creator access required' }, { status: 403 });
  }

  const body = await request.json().catch(() => ({}));
  const parsed = parseProductBody(body);
  if ('error' in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 });

  const supabase = await createClient();
  const { data, error } = await supabase
    .from('marketplace_products')
    .insert({ creator_id: creator.id, ...parsed.values })
    .select('id, status')
    .single();

  if (error || !data) {
    return NextResponse.json({ error: 'Failed to create product' }, { status: 500 });
  }
  return NextResponse.json({ success: true, product: data });
}
