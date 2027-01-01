'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

type ProductFormProps = {
  productId?: string;
  initial?: {
    title: string;
    description: string;
    category: string;
    price: number;
    file_url: string;
    thumbnail_url: string;
  };
};

export default function ProductForm({ productId, initial }: ProductFormProps) {
  const router = useRouter();
  const [title, setTitle] = useState(initial?.title ?? '');
  const [description, setDescription] = useState(initial?.description ?? '');
  const [category, setCategory] = useState(initial?.category ?? '');
  const [price, setPrice] = useState(initial ? String(initial.price) : '');
  const [fileUrl, setFileUrl] = useState(initial?.file_url ?? '');
  const [thumbnailUrl, setThumbnailUrl] = useState(initial?.thumbnail_url ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (submitForReview: boolean) => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(productId ? `/api/creator/products/${productId}` : '/api/creator/products', {
        method: productId ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title,
          description,
          category,
          price: Number(price),
          file_url: fileUrl,
          thumbnail_url: thumbnailUrl,
          submit_for_review: submitForReview,
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body?.error ?? 'Save failed');
      router.push('/creator/products');
      router.refresh();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  const inputCls = 'w-full border border-slate-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-blue-500';

  return (
    <div className="space-y-5">
      <div>
        <label className="block text-sm font-medium text-slate-700 mb-1">Title</label>
        <input className={inputCls} value={title} onChange={(e) => setTitle(e.target.value)} required />
      </div>
      <div>
        <label className="block text-sm font-medium text-slate-700 mb-1">Description</label>
        <textarea className={inputCls} rows={5} value={description} onChange={(e) => setDescription(e.target.value)} required />
      </div>
      <div className="grid gap-5 sm:grid-cols-2">
        <div>
          <label className="block text-sm font-medium text-slate-700 mb-1">Category</label>
          <input className={inputCls} value={category} onChange={(e) => setCategory(e.target.value)} required />
        </div>
        <div>
          <label className="block text-sm font-medium text-slate-700 mb-1">Price (USD)</label>
          <input className={inputCls} type="number" min="0" step="0.01" value={price} onChange={(e) => setPrice(e.target.value)} required />
        </div>
      </div>
      <div>
        <label className="block text-sm font-medium text-slate-700 mb-1">Deliverable file URL</label>
        <input className={inputCls} value={fileUrl} onChange={(e) => setFileUrl(e.target.value)} placeholder="https://…" required />
      </div>
      <div>
        <label className="block text-sm font-medium text-slate-700 mb-1">Thumbnail URL (optional)</label>
        <input className={inputCls} value={thumbnailUrl} onChange={(e) => setThumbnailUrl(e.target.value)} placeholder="https://…" />
      </div>
      {error && <p className="text-sm text-red-600">{error}</p>}
      <div className="flex gap-3">
        <button
          type="button"
          disabled={busy}
          onClick={() => submit(false)}
          className="px-5 py-2.5 rounded-lg border border-slate-300 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
        >
          Save draft
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => submit(true)}
          className="px-5 py-2.5 rounded-lg bg-brand-blue-600 text-white text-sm font-semibold hover:bg-brand-blue-700 disabled:opacity-50"
        >
          {busy ? 'Saving…' : 'Submit for review'}
        </button>
      </div>
    </div>
  );
}
