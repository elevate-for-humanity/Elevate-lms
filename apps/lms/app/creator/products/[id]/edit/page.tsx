import { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Breadcrumbs } from '@/components/ui/Breadcrumbs';
import { requireCreator } from '@/lib/creator';
import { createClient } from '@/lib/supabase/server';
import ProductForm from '../../ProductForm';

export const metadata: Metadata = {
  title: 'Edit Product | Creator',
  description: 'Edit a marketplace product',
};

export const dynamic = 'force-dynamic';

export default async function EditCreatorProductPage({ params }: { params: Promise<{ id: string }> }) {
  const { creator } = await requireCreator();
  const { id } = await params;
  const supabase = await createClient();

  const { data: product } = await supabase
    .from('marketplace_products')
    .select('id, title, description, category, price_cents, file_url, thumbnail_url, status, rejection_reason')
    .eq('id', id)
    .eq('creator_id', creator.id)
    .maybeSingle();

  if (!product) notFound();

  return (
    <div className="min-h-screen bg-white py-8 px-4">
      <div className="max-w-7xl mx-auto px-4 py-4">
        <Breadcrumbs
          items={[
            { label: 'Creator', href: '/creator' },
            { label: 'Products', href: '/creator/products' },
            { label: 'Edit Product' },
          ]}
        />
      </div>
      <div className="max-w-3xl mx-auto">
        <h1 className="text-3xl font-bold mb-2">Edit Product</h1>
        <p className="text-slate-600 mb-4">
          Current status: <span className="font-semibold">{String(product.status).replace(/_/g, ' ')}</span>.
          Saving changes sends the product back through review before it appears publicly.
        </p>
        {product.status === 'rejected' && product.rejection_reason && (
          <p className="mb-6 rounded-lg bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700">
            Reviewer note: {product.rejection_reason}
          </p>
        )}
        <ProductForm
          productId={product.id}
          initial={{
            title: product.title ?? '',
            description: product.description ?? '',
            category: product.category ?? '',
            price: (product.price_cents ?? 0) / 100,
            file_url: product.file_url ?? '',
            thumbnail_url: product.thumbnail_url ?? '',
          }}
        />
      </div>
    </div>
  );
}
