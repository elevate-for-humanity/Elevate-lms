import Link from 'next/link';
import { ArrowRight } from 'lucide-react';

export function BuyButton({ productId, variant = 'primary' }: { productId: string; variant?: 'primary' | 'white' }) {
  const colors = variant === 'white' ? 'bg-white text-brand-blue-600 hover:bg-brand-blue-50' : 'bg-brand-blue-600 text-white hover:bg-brand-blue-700';
  return (
    <Link href={`/contact?topic=store-delivery&product=${encodeURIComponent(productId)}`}
      className={`inline-flex items-center gap-2 rounded-lg px-8 py-4 font-semibold transition ${colors}`}>
      Request guide delivery <ArrowRight className="h-5 w-5" />
    </Link>
  );
}
