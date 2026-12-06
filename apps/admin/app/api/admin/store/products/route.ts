/**
 * POST /api/admin/store/products
 * Creates or updates a store product and its price rows.
 */

import { NextRequest, NextResponse } from 'next/server';
import { apiRequireAdmin } from '@/lib/admin/guards';
import { requireAdminClient } from '@/lib/supabase/admin';
import { safeError, safeDbError } from '@/lib/api/safe-error';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { z } from 'zod';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const PriceTierSchema = z.object({
  price: z.number().finite().min(0).max(21474836.47),
  name: z.string().trim().min(1),
  features: z.array(z.string()).default([]),
});

const BodySchema = z.object({
  id: z.string().uuid().optional(),
  name: z.string().trim().min(1),
  description: z.string().default(''),
  features: z.array(z.string()).optional(),
  status: z.enum(['draft', 'active', 'archived']).default('active'),
  pricing: z.record(z.string().trim().min(1), PriceTierSchema).optional(),
});

export async function POST(request: NextRequest) {
  const rateLimited = await applyRateLimit(request, 'api');
  if (rateLimited) return rateLimited;

  const auth = await apiRequireAdmin(request);
  if (auth.error) return auth.error;

  const raw = await request.json().catch(() => null);
  if (!raw) return safeError('Invalid JSON', 400);

  const parsed = BodySchema.safeParse(raw);
  if (!parsed.success) {
    return safeError(`Validation failed: ${parsed.error.issues.map((i) => i.message).join(', ')}`, 400);
  }

  const { id, name, description, status, features, pricing } = parsed.data;
  const db = await requireAdminClient();
  const tiers = pricing && Object.fromEntries(Object.entries(pricing).map(([key, tier]) => [
    key, { name: tier.name, features: tier.features, amount_cents: Math.round(tier.price * 100) },
  ]));
  const { data, error } = await db.rpc('save_admin_store_product', {
    p_id: id ?? crypto.randomUUID(), p_name: name, p_description: description,
    p_status: status, p_features: features ?? null, p_pricing: tiers ?? null,
  });
  if (error) return safeDbError(error, 'Failed to save store product and prices');
  return NextResponse.json(data, { status: id ? 200 : 201 });
}

export async function GET(request: NextRequest) {
  const auth = await apiRequireAdmin(request);
  if (auth.error) return auth.error;

  const db = await requireAdminClient();
  const { data, error } = await db
    .from('store_products')
    .select('id, name, description, status, created_at, updated_at')
    .order('created_at', { ascending: false });

  if (error) return safeDbError(error, 'Failed to fetch products');
  return NextResponse.json({ products: data ?? [] });
}
