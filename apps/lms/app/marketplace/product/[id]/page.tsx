import { Metadata } from 'next';
import { notFound } from 'next/navigation';
import Image from 'next/image';
import { createClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

type ProductPageProps = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: ProductPageProps): Promise<Metadata> {
  const { id } = await params;
  const supabase = await createClient();
  const { data: product } = await supabase
    .from('marketplace_products')
    .select('title, description')
    .eq('id', id)
    .eq('status', 'approved')
    .maybeSingle();
  if (!product) return { title: 'Product | Elevate For Humanity' };
  return { title: `${product.title} | Elevate For Humanity`, description: product.description ?? undefined };
}

export default async function MarketplaceProductPage({ params }: ProductPageProps) {
  const { id } = await params;
  const supabase = await createClient();

  const { data: product } = await supabase
    .from('marketplace_products')
    .select('id, title, description, price_cents, thumbnail_url, category, created_at, creator:marketplace_creators(display_name)')
    .eq('id', id)
    .eq('status', 'approved')
    .maybeSingle();

  if (!product) notFound();

  const creator = Array.isArray(product.creator) ? product.creator[0] : product.creator;
  const price = ((product.price_cents ?? 0) / 100).toFixed(2);

  return (
    <div className="min-h-screen bg-slate-50">
      <div className="max-w-4xl mx-auto px-4 py-12">
        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
          {product.thumbnail_url && (
            <div className="relative h-64 w-full">
              <Image src={product.thumbnail_url} alt={product.title} fill className="object-cover" />
            </div>
          )}
          <div className="p-8">
            {product.category && (
              <span className="inline-block text-xs font-semibold uppercase tracking-wide bg-slate-100 text-slate-600 px-2 py-1 rounded">
                {product.category}
              </span>
            )}
            <h1 className="mt-3 text-3xl font-bold text-slate-900">{product.title}</h1>
            {creator?.display_name && (
              <p className="mt-2 text-sm text-slate-500">by {creator.display_name}</p>
            )}
            <p className="mt-3 text-2xl font-bold text-slate-900">${price}</p>
            {product.description && (
              <div className="mt-6 text-slate-700 whitespace-pre-line">{product.description}</div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
