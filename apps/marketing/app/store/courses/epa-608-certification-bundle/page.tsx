import Link from 'next/link';
import { redirect } from 'next/navigation';

// This page is intentionally removed from the store.
// It was an enrollment offer, not a store product.
export default function EscoEpa608BundlePage() {
  redirect('/store');
}
