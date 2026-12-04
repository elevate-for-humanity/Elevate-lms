'use client';

import { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  XCircle,
  FileText,
  User,
  Calendar,
  AlertCircle,
  CheckCircle,
  RefreshCw,
} from 'lucide-react';

interface Props {
  document: any;
  adminId: string;
}

export function DocumentReviewForm({ document, adminId }: Props) {
  const router = useRouter();
  const [docUrl, setDocUrl] = useState(document.file_url);
  const [urlExpired, setUrlExpired] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  // Auto-refresh URL before it expires (refresh at 45s of 60s TTL)
  useEffect(() => {
    if (!docUrl) return;
    const timer = setTimeout(() => setUrlExpired(true), 45_000);
    return () => clearTimeout(timer);
  }, [docUrl]);

  const refreshUrl = useCallback(async (): Promise<string | null> => {
    setRefreshing(true);
    try {
      const res = await fetch(
        `/api/admin/documents/signed-url?id=${encodeURIComponent(document.id)}`,
      );
      if (res.ok) {
        const { url } = await res.json();
        if (url) {
          setDocUrl(url);
          setUrlExpired(false);
          return url;
        }
      }
    } catch {
      return null;
    } finally {
      setRefreshing(false);
    }
    return null;
  }, [document.id]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [action, setAction] = useState<'approve' | 'reject' | null>(null);
  const [rejectionReason, setRejectionReason] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!action) return;

    setLoading(true);
    setError('');

    try {
      const response = await fetch('/api/admin/documents/review', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          documentId: document.id,
          action,
          rejectionReason: action === 'reject' ? rejectionReason : null,
          adminId,
        }),
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || 'Failed to review document');
      }

      window.dispatchEvent(new Event('document-review-updated'));
      router.push('/documents/review?success=true');
      router.refresh();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to review document');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      {error && (
        <div className="p-4 bg-brand-red-50 border-2 border-brand-red-600 rounded-lg flex items-start gap-3">
          <AlertCircle className="w-6 h-6 text-brand-red-600 flex-shrink-0 mt-0.5" />
          <div>
            <h3 className="font-bold text-brand-red-900">Error</h3>
            <p className="text-brand-red-800">{error}</p>
          </div>
        </div>
      )}

      {/* Document Info */}
      <div className="bg-white rounded-lg shadow-sm border p-6">
        <h2 className="text-2xl font-bold mb-4">Document Information</h2>
        <div className="space-y-3">
          <div className="flex items-start gap-3">
            <FileText className="w-5 h-5 text-slate-400 mt-0.5" />
            <div>
              <p className="text-sm text-black">File Name</p>
              <p className="font-semibold text-black">{document.file_name}</p>
            </div>
          </div>
          <div className="flex items-start gap-3">
            <FileText className="w-5 h-5 text-slate-400 mt-0.5" />
            <div>
              <p className="text-sm text-black">Document Type</p>
              <p className="font-semibold text-black">
                {(typeof document.document_type === 'string' && document.document_type.trim()
                  ? document.document_type
                  : 'Uploaded Document'
                )
                  .replace(/_/g, ' ')
                  .replace(/\b\w/g, (l: string) => l.toUpperCase())}
              </p>
            </div>
          </div>
          <div className="flex items-start gap-3">
            <User className="w-5 h-5 text-slate-400 mt-0.5" />
            <div>
              <p className="text-sm text-black">Uploaded By</p>
              <p className="font-semibold text-black">
                {document.profiles?.full_name ||
                  (document.owner_type
                    ? document.owner_type.replaceAll('_', ' ')
                    : 'Owner not linked')}
              </p>
              <p className="text-sm text-black">
                {[document.profiles?.email, document.profiles?.role].filter(Boolean).join(' · ')}
              </p>
            </div>
          </div>
          <div className="flex items-start gap-3">
            <Calendar className="w-5 h-5 text-slate-400 mt-0.5" />
            <div>
              <p className="text-sm text-black">Upload Date</p>
              <p className="font-semibold text-black">
                {new Date(document.created_at).toLocaleString('en-US')}
              </p>
            </div>
          </div>
          <div className="flex items-start gap-3">
            <FileText className="w-5 h-5 text-slate-400 mt-0.5" />
            <div>
              <p className="text-sm text-black">File Size</p>
              <p className="font-semibold text-black">
                {typeof document.file_size === 'number'
                  ? `${(document.file_size / 1024 / 1024).toFixed(2)} MB`
                  : 'Size unavailable'}
              </p>
            </div>
          </div>
        </div>
      </div>

      {document.application_id && (
        <Link
          href={`/applications/review/${document.application_id}`}
          className="mb-4 inline-block text-brand-blue-700 underline"
        >
          Open linked application
        </Link>
      )}

      {/* Document Preview */}
      <div className="bg-white rounded-lg shadow-sm border p-6">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-2xl font-bold">Document Preview</h2>
          {document.hasStorageLocator && (
            <button
              onClick={refreshUrl}
              disabled={refreshing}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm text-brand-blue-600 hover:bg-brand-blue-50 rounded-lg transition"
              aria-label="Refresh document URL"
            >
              <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
              {refreshing ? 'Refreshing…' : 'Refresh'}
            </button>
          )}
        </div>
        {urlExpired && (
          <div className="bg-yellow-50 border border-yellow-200 rounded-lg p-3 mb-4 flex items-center gap-2 text-sm text-yellow-800">
            <AlertCircle className="w-4 h-4 flex-shrink-0" />
            Document link may have expired.
            <button onClick={refreshUrl} className="underline font-medium">
              Click to refresh
            </button>
          </div>
        )}
        <div className="relative border rounded-lg overflow-hidden">
          {!docUrl ? (
            <p role="status" className="p-4 text-sm text-slate-700">
              No file could be opened from private storage.
            </p>
          ) : document.mime_type === 'application/pdf' ? (
            <iframe src={docUrl} className="w-full h-[600px]" title="Document Preview" />
          ) : (
            <div className="relative w-full min-h-[400px]">
              {docUrl && (
                <img
                  src={docUrl}
                  alt="Document"
                  className="h-auto max-h-[700px] w-full object-contain"
                />
              )}
            </div>
          )}
        </div>
        <div className="mt-4">
          <button
            disabled={!document.hasStorageLocator || refreshing}
            onClick={async () => {
              const freshUrl = await refreshUrl();
              if (freshUrl) window.open(freshUrl, '_blank', 'noopener,noreferrer');
            }}
            className="text-brand-blue-600 hover:underline font-semibold"
          >
            Open in New Tab →
          </button>
        </div>
      </div>

      {/* Review Actions */}
      {/* 'unknown' rows arrived with a status the review workflow does not
          recognise (or none at all). They are reviewable from here once the
          backfill/RPC change accepts them; approving always requires a
          stored file to look at, while rejecting a file-less record is the
          way to clear a broken row. */}
      {(document.status === 'pending' || document.status === 'unknown') && !docUrl && (
        <p role="status" className="rounded-lg border border-amber-200 bg-amber-50 p-4">
          No file could be opened from private storage. This record can only be rejected —
          approving requires a stored file to review. Rejection needs a reason below.
        </p>
      )}
      {document.status === 'unknown' && docUrl && (
        <p role="status" className="rounded-lg border border-slate-300 bg-slate-50 p-4">
          This document arrived with an unrecognized status. Reviewing it here records a
          decision.
        </p>
      )}
      {(document.status === 'pending' || document.status === 'unknown') && (
        <form onSubmit={handleSubmit} className="bg-white rounded-lg shadow-sm border p-6">
          <h2 className="text-2xl font-bold mb-4">Review Decision</h2>

          <div className="space-y-4 mb-6">
            <button
              type="button"
              disabled={!docUrl}
              onClick={() => setAction('approve')}
              className={`w-full p-4 border-2 rounded-lg flex items-center gap-3 transition ${
                action === 'approve'
                  ? 'border-brand-green-600 bg-brand-green-50'
                  : 'border-slate-300 hover:border-brand-green-600'
              } ${!docUrl ? 'opacity-50 cursor-not-allowed' : ''}`}
            >
              <span className="text-slate-400 flex-shrink-0">•</span>
              <div className="text-left">
                <p
                  className={`font-bold ${action === 'approve' ? 'text-brand-green-900' : 'text-black'}`}
                >
                  Approve Document
                </p>
                <p
                  className={`text-sm ${action === 'approve' ? 'text-brand-green-700' : 'text-black'}`}
                >
                  {docUrl
                    ? 'Document meets requirements and is approved'
                    : 'Unavailable — no stored file to review'}
                </p>
              </div>
            </button>

            <button
              type="button"
              onClick={() => setAction('reject')}
              className={`w-full p-4 border-2 rounded-lg flex items-center gap-3 transition ${
                action === 'reject'
                  ? 'border-brand-red-600 bg-brand-red-50'
                  : 'border-slate-300 hover:border-brand-red-600'
              }`}
            >
              <XCircle
                className={`w-6 h-6 ${action === 'reject' ? 'text-brand-red-600' : 'text-slate-400'}`}
              />
              <div className="text-left">
                <p
                  className={`font-bold ${action === 'reject' ? 'text-brand-red-900' : 'text-black'}`}
                >
                  Reject Document
                </p>
                <p
                  className={`text-sm ${action === 'reject' ? 'text-brand-red-700' : 'text-black'}`}
                >
                  Document does not meet requirements
                </p>
              </div>
            </button>
          </div>

          {action === 'reject' && (
            <div className="mb-6">
              <label className="block text-sm font-semibold mb-2">Rejection Reason *</label>
              <textarea
                value={rejectionReason}
                onChange={(e) => setRejectionReason(e.target.value)}
                required
                rows={4}
                placeholder="Explain why this document is being rejected..."
                className="w-full px-4 py-2 border rounded-lg focus:ring-2 focus:ring-brand-blue-500"
              />
            </div>
          )}

          <div className="flex justify-end gap-4">
            <button
              type="button"
              onClick={() => router.back()}
              className="px-8 py-3 border-2 border-slate-300 text-black font-semibold rounded-lg hover:bg-slate-50 transition"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={
                loading ||
                !action ||
                (action === 'approve' && !docUrl) ||
                (action === 'reject' && !rejectionReason)
              }
              className="px-8 py-3 bg-brand-blue-600 text-white font-semibold rounded-lg hover:bg-brand-blue-700 transition disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {loading ? 'Submitting...' : 'Submit Review'}
            </button>
          </div>
        </form>
      )}

      {['approved', 'rejected'].includes(document.status) && (
        <div
          className={`p-6 rounded-lg border-2 ${
            document.status === 'approved'
              ? 'bg-brand-green-50 border-brand-green-600'
              : 'bg-brand-red-50 border-brand-red-600'
          }`}
        >
          <h2 className="text-xl font-bold mb-2">
            {document.status === 'approved' ? 'Document Approved' : 'Document Rejected'}
          </h2>
          {document.reviewed_at && (
            <p className="text-sm mb-4">
              Reviewed on {new Date(document.reviewed_at).toLocaleString('en-US')}
            </p>
          )}
          {document.rejection_reason && (
            <div className="p-4 bg-white rounded-lg border">
              <p className="text-sm font-semibold mb-1">Rejection Reason:</p>
              <p className="text-sm">{document.rejection_reason}</p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
