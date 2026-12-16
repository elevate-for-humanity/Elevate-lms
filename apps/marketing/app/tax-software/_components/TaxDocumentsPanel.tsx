'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  TAX_DOCUMENT_CATEGORIES,
  TAX_DOCUMENT_CATEGORY_LABELS,
  type TaxDocumentCategory,
} from '@/lib/tax-software/documents';

type TaxDocument = {
  id: string;
  category: TaxDocumentCategory;
  file_name: string;
  mime_type: string;
  file_size_bytes: number;
  created_at: string;
};

/**
 * Secure document upload for the return: PDF/JPEG/PNG/WebP up to 10 MB,
 * stored privately under the taxpayer's account. Downloads are short-lived
 * signed links; every upload/download/delete is audited server-side.
 */
export function TaxDocumentsPanel({ returnId }: { returnId: string }) {
  const input = useRef<HTMLInputElement>(null);
  const [documents, setDocuments] = useState<TaxDocument[]>([]);
  const [category, setCategory] = useState<TaxDocumentCategory>('w2');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await fetch(
        '/api/tax/returns/documents?returnId=' + encodeURIComponent(returnId),
        { cache: 'no-store' },
      );
      const body = await res.json();
      if (!res.ok) throw Error(body.error || 'Unable to load documents');
      setDocuments(body.documents ?? []);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to load documents');
    }
  }, [returnId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function upload(file: File) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const form = new FormData();
      form.set('returnId', returnId);
      form.set('category', category);
      form.set('file', file);
      const res = await fetch('/api/tax/returns/documents', { method: 'POST', body: form });
      const body = await res.json();
      if (!res.ok) throw Error(body.error || 'Unable to upload document');
      setNotice(`${file.name} uploaded securely.`);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to upload document');
    } finally {
      setBusy(false);
    }
  }

  async function download(document: TaxDocument) {
    setError('');
    try {
      const res = await fetch(
        '/api/tax/returns/documents?returnId=' +
          encodeURIComponent(returnId) +
          '&documentId=' +
          encodeURIComponent(document.id),
        { cache: 'no-store' },
      );
      const body = await res.json();
      if (!res.ok) throw Error(body.error || 'Unable to prepare download');
      window.open(body.downloadUrl, '_blank', 'noopener,noreferrer');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to prepare download');
    }
  }

  async function remove(document: TaxDocument) {
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/tax/returns/documents', {
        method: 'DELETE',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ returnId, documentId: document.id }),
      });
      const body = await res.json();
      if (!res.ok) throw Error(body.error || 'Unable to delete document');
      setNotice(`${document.file_name} deleted.`);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to delete document');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="mt-10" aria-labelledby="tax-documents-heading">
      <h2 id="tax-documents-heading" className="text-2xl font-bold">
        Your tax documents
      </h2>
      <p className="mt-3 text-slate-600">
        Upload W-2s, 1099s, photo ID and supporting records as a PDF or photo
        (JPEG, PNG or WebP, up to 10 MB). Documents are stored privately in
        your account — never email tax documents or Social Security numbers.
      </p>
      <div className="mt-5 flex flex-wrap items-end gap-4">
        <div>
          <label htmlFor="tax-document-category" className="block font-semibold">
            Document type
          </label>
          <select
            id="tax-document-category"
            value={category}
            onChange={(e) => setCategory(e.target.value as TaxDocumentCategory)}
            className="mt-2 rounded-lg border p-3"
          >
            {TAX_DOCUMENT_CATEGORIES.map((value) => (
              <option key={value} value={value}>
                {TAX_DOCUMENT_CATEGORY_LABELS[value]}
              </option>
            ))}
          </select>
        </div>
        <input
          ref={input}
          type="file"
          accept="application/pdf,image/jpeg,image/png,image/webp"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void upload(file);
            e.target.value = '';
          }}
        />
        <button
          onClick={() => input.current?.click()}
          disabled={busy}
          className="rounded-xl bg-sky-800 px-6 py-3 font-semibold text-white disabled:opacity-50"
        >
          {busy ? 'Working…' : 'Upload document'}
        </button>
      </div>
      {documents.length === 0 ? (
        <p className="mt-5 text-slate-600">No documents uploaded for this return yet.</p>
      ) : (
        <ul className="mt-5 space-y-3">
          {documents.map((document) => (
            <li
              key={document.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-4"
            >
              <div>
                <p className="font-semibold">{document.file_name}</p>
                <p className="text-sm text-slate-600">
                  {TAX_DOCUMENT_CATEGORY_LABELS[document.category] ?? document.category} ·{' '}
                  {(document.file_size_bytes / 1024).toFixed(0)} KB ·{' '}
                  {new Date(document.created_at).toLocaleDateString()}
                </p>
              </div>
              <div className="flex gap-4">
                <button
                  onClick={() => void download(document)}
                  className="font-semibold text-sky-800 underline"
                >
                  Download
                </button>
                <button
                  onClick={() => void remove(document)}
                  disabled={busy}
                  className="font-semibold text-red-800 underline disabled:opacity-50"
                >
                  Delete
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {notice && (
        <p role="status" className="mt-4 font-semibold text-emerald-800">
          {notice}
        </p>
      )}
      {error && (
        <p role="alert" className="mt-4 rounded-lg bg-red-50 p-4 font-semibold text-red-800">
          {error}
        </p>
      )}
    </section>
  );
}
