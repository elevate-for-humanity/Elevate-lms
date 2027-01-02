import { Metadata } from 'next';
import { Breadcrumbs } from '@/components/ui/Breadcrumbs';
import { requireCreator } from '@/lib/creator';
import ProductForm from '../ProductForm';

export const metadata: Metadata = {
  title: 'New Product | Creator',
  description: 'Create a new marketplace product',
};

export const dynamic = 'force-dynamic';

export default async function NewCreatorProductPage() {
  await requireCreator();
  return (
    <div className="min-h-screen bg-white py-8 px-4">
      <div className="max-w-7xl mx-auto px-4 py-4">
        <Breadcrumbs
          items={[
            { label: 'Creator', href: '/creator' },
            { label: 'Products', href: '/creator/products' },
            { label: 'New Product' },
          ]}
        />
      </div>
      <div className="max-w-3xl mx-auto">
        <h1 className="text-3xl font-bold mb-2">Add New Product</h1>
        <p className="text-slate-600 mb-8">
          Products submitted for review appear in the marketplace once an admin approves them.
        </p>
        <ProductForm />
      </div>
    </div>
  );
}
