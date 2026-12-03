import { SecureDocumentLink } from '@/components/admin/SecureDocumentLink';
import { Metadata } from 'next';
import { requireRole } from '@/lib/auth/require-role';
import { requireAdminClient } from '@/lib/supabase/admin';
import Link from 'next/link';
import { FileText, XCircle, Clock, Eye } from 'lucide-react';
import {
  isNonReviewDocumentRecord,
  isQaDocumentRecord,
  normalizeDocumentReviewStatus,
  resolveDocumentStorageLocator,
} from '@/lib/admin/document-record';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Review Documents | Admin',
  description: 'Review and approve uploaded documents',
};

export default async function AdminDocumentReviewPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; includeQa?: string }>;
}) {
  await requireRole(['admin']);
  const supabase = await requireAdminClient();
  const resolvedSearchParams = await searchParams;
  const requestedStatus = resolvedSearchParams.status;
  const includeQa = resolvedSearchParams.includeQa === '1';
  const activeStatus = ['pending', 'approved', 'rejected', 'unknown'].includes(
    requestedStatus ?? '',
  )
    ? requestedStatus
    : 'all';

  // Get all documents with user info
  const { data: rawDocuments, error: documentsError } = await supabase
    .from('documents')
    .select('*')
    .order('created_at', { ascending: false });
  if (documentsError) throw new Error('Document review data is unavailable.');

  // Recurring-payment releases are reviewed on the billing page, not here —
  // but staff land on Document Review first, so surface the pending count
  // and a link instead of leaving the queue invisible. A failed count must
  // never break this page — the releases card simply stays hidden.
  const { count: pendingReleaseCount } = await supabase
    .from('billing_migration_authorizations')
    .select('id', { count: 'exact', head: true })
    .eq('status', 'submitted');

  // Hydrate profiles separately (user_id has no FK to profiles)
  const docUserIds = [...new Set((rawDocuments ?? []).map((d: any) => d.user_id).filter(Boolean))];
  const { data: docProfiles, error: profilesError } = docUserIds.length
    ? await supabase.from('profiles').select('id, full_name, email, role').in('id', docUserIds)
    : { data: [], error: null };
  if (profilesError) throw new Error('Document owner data is unavailable.');
  const docProfileMap = Object.fromEntries((docProfiles ?? []).map((p: any) => [p.id, p]));
  const hydratedDocuments = (rawDocuments ?? []).map((d: any) => ({
    ...d,
    profiles: docProfileMap[d.user_id] ?? null,
    review_status: normalizeDocumentReviewStatus(d.status),
    has_storage_locator: Boolean(resolveDocumentStorageLocator(d)),
  }));
  const qaDocuments = hydratedDocuments.filter(isQaDocumentRecord);
  const systemDocuments = hydratedDocuments.filter(isNonReviewDocumentRecord);
  const documents = hydratedDocuments.filter(
    (doc) => (includeQa || !isQaDocumentRecord(doc)) && !isNonReviewDocumentRecord(doc),
  );

  // Document viewing is handled on-demand via SecureDocumentLink,
  // which routes through /api/admin/documents/signed-url with audit logging.
  // No server-side signed URLs are generated here.
  const docsWithUrls = (documents || []).map((doc) => ({
    ...doc,
    view_url: null, // URLs generated on-demand via SecureDocumentLink
  }));

  const pendingDocs = docsWithUrls.filter((d) => d.review_status === 'pending') || [];
  const approvedDocs = docsWithUrls.filter((d) => d.review_status === 'approved') || [];
  const rejectedDocs = docsWithUrls.filter((d) => d.review_status === 'rejected') || [];
  const unknownDocs = docsWithUrls.filter((d) => d.review_status === 'unknown') || [];
  const visibleDocuments =
    activeStatus === 'all'
      ? docsWithUrls
      : docsWithUrls.filter((doc) => doc.review_status === activeStatus);
  const documentTypeLabel = (value: unknown) =>
    typeof value === 'string' && value.trim()
      ? value.replace(/_/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase())
      : 'Uploaded Document';

  const getStatusIcon = (status: string) => {
    switch (status) {
      case 'approved':
        return <span className="text-slate-400 flex-shrink-0">•</span>;
      case 'pending':
        return <Clock className="w-5 h-5 text-yellow-600" />;
      case 'rejected':
        return <XCircle className="w-5 h-5 text-brand-red-600" />;
      default:
        return <FileText className="w-5 h-5 text-slate-400" />;
    }
  };

  const getStatusBadge = (status: string) => {
    const styles = {
      approved: 'bg-brand-green-100 text-brand-green-800 border-brand-green-300',
      pending: 'bg-yellow-100 text-yellow-800 border-yellow-300',
      rejected: 'bg-brand-red-100 text-brand-red-800 border-brand-red-300',
    };
    return styles[status as keyof typeof styles] || 'bg-slate-100 text-black border-slate-300';
  };

  return (
    <div className="min-h-screen bg-white">
      {/* Hero Image */}
      {/* Header */}
      <section className="border-b py-8">
        <div className="max-w-7xl mx-auto px-6">
          <div className="flex flex-col items-start gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <h1 className="text-4xl font-bold text-black mb-2">Document Review</h1>
              <p className="text-lg text-black">Review and approve uploaded documents</p>
            </div>
            <Link
              href="/dashboard"
              className="inline-flex min-h-11 w-full items-center justify-center rounded-lg bg-slate-200 px-6 py-3 font-semibold text-black transition hover:bg-slate-300 sm:w-auto"
            >
              Back to Dashboard
            </Link>
          </div>
        </div>
      </section>

      <div className="max-w-7xl mx-auto px-6 py-12">
        <div className="mb-8 grid gap-4 md:grid-cols-3">
          <div className="rounded-2xl border-2 border-brand-blue-300 bg-brand-blue-50 p-5">
            <p className="font-black text-slate-950">Learner & Apprentice Documents</p>
            <p className="mt-1 text-sm text-slate-700">
              You are viewing the primary learner-document queue below.
            </p>
          </div>
          <Link
            href="/program-holder-documents"
            className="rounded-2xl border border-slate-200 bg-white p-5 hover:border-brand-blue-400"
          >
            <p className="font-black text-slate-950">Program Holder Documents</p>
            <p className="mt-1 text-sm text-slate-700">
              Open agreements, insurance, licenses, and provider files.
            </p>
          </Link>
          <Link
            href="/wioa/documents"
            className="rounded-2xl border border-slate-200 bg-white p-5 hover:border-brand-blue-400"
          >
            <p className="font-black text-slate-950">WIOA Documents</p>
            <p className="mt-1 text-sm text-slate-700">
              Open funding eligibility and workforce documentation.
            </p>
          </Link>
        </div>
        {/* Stats */}
        <div className="grid md:grid-cols-6 gap-6 mb-8">
          <div className="bg-white rounded-lg shadow-sm border p-6">
            <div className="flex items-center justify-between mb-2">
              <FileText className="w-8 h-8 text-brand-blue-600" />
              <span className="text-3xl font-bold text-black">{documents?.length || 0}</span>
            </div>
            <div className="text-sm text-black">Total Documents</div>
          </div>

          <div className="bg-yellow-50 border-2 border-yellow-600 rounded-lg p-6">
            <div className="flex items-center justify-between mb-2">
              <Clock className="w-8 h-8 text-yellow-600" />
              <span className="text-3xl font-bold text-yellow-900">{pendingDocs.length}</span>
            </div>
            <div className="text-sm text-yellow-900 font-semibold">Pending Review</div>
          </div>

          <div className="bg-white rounded-lg shadow-sm border p-6">
            <div className="flex items-center justify-between mb-2">
              <span className="text-slate-400 flex-shrink-0">•</span>
              <span className="text-3xl font-bold text-black">{approvedDocs.length}</span>
            </div>
            <div className="text-sm text-black">Approved</div>
          </div>

          <div className="bg-white rounded-lg shadow-sm border p-6">
            <div className="flex items-center justify-between mb-2">
              <XCircle className="w-8 h-8 text-brand-red-600" />
              <span className="text-3xl font-bold text-black">{rejectedDocs.length}</span>
            </div>
            <div className="text-sm text-black">Rejected</div>
          </div>
          <div className="rounded-lg border bg-slate-50 p-6">
            <div className="mb-2 flex items-center justify-between">
              <FileText className="h-8 w-8 text-slate-500" />
              <span className="text-3xl font-bold text-slate-800">{qaDocuments.length}</span>
            </div>
            <div className="text-sm text-slate-700">QA/test uploads excluded</div>
          </div>
          <div className="rounded-lg border bg-slate-50 p-6">
            <div className="mb-2 flex items-center justify-between">
              <FileText className="h-8 w-8 text-slate-500" />
              <span className="text-3xl font-bold text-slate-800">{systemDocuments.length}</span>
            </div>
            <div className="text-sm text-slate-700">System files excluded</div>
          </div>
        </div>

        {/* Recurring-payment releases live on the billing page, not in this
            queue — surface them here so a submitted release is never missed. */}
        {(pendingReleaseCount ?? 0) > 0 && (
          <div className="mb-8 rounded-lg border-2 border-brand-blue-300 bg-brand-blue-50 p-6">
            <div className="flex flex-col items-start justify-between gap-4 sm:flex-row sm:items-center">
              <div>
                <h2 className="text-xl font-bold text-black">
                  Recurring-payment releases awaiting review ({pendingReleaseCount})
                </h2>
                <p className="mt-1 text-sm text-black">
                  Learners see these as &ldquo;submitted and awaiting staff approval&rdquo; on
                  their billing page. Review the signed release on the billing page — approving
                  it lets the learner approve the PayPal billing agreement.
                </p>
              </div>
              <Link
                href="/billing/subscriptions"
                className="inline-flex min-h-11 shrink-0 items-center justify-center rounded-lg bg-brand-blue-600 px-6 py-3 font-semibold text-white transition hover:bg-brand-blue-700"
              >
                Review releases
              </Link>
            </div>
          </div>
        )}

        {/* Pending Documents */}
        {pendingDocs.length > 0 && (activeStatus === 'all' || activeStatus === 'pending') && (
          <div className="bg-white rounded-lg shadow-sm border p-6 mb-8">
            <h2 className="text-2xl font-bold text-black mb-4">
              Pending Review ({pendingDocs.length})
            </h2>
            <div className="space-y-3">
              {pendingDocs.map((doc) => (
                <div
                  key={doc.id}
                  className="flex flex-col items-stretch gap-4 rounded-lg border border-yellow-200 bg-yellow-50 p-4 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="flex min-w-0 flex-1 items-start gap-3">
                    {getStatusIcon(doc.review_status)}
                    <div className="min-w-0 flex-1">
                      <h3 className="break-words font-semibold text-black">{doc.file_name}</h3>
                      <p className="mt-1 break-words text-sm text-black">
                        {documentTypeLabel(doc.document_type)} •{' '}
                        {doc.profiles?.full_name ||
                          (doc.owner_type
                            ? doc.owner_type.replaceAll('_', ' ')
                            : 'Owner not linked')}
                        {doc.profiles?.role && ` (${doc.profiles.role})`} • Uploaded{' '}
                        {new Date(doc.created_at).toLocaleDateString()}
                      </p>
                      {doc.application_id && (
                        <Link
                          href={`/applications/review/${doc.application_id}`}
                          className="text-sm text-brand-blue-700 underline"
                        >
                          Open linked application
                        </Link>
                      )}
                    </div>
                  </div>
                  <div className="flex w-full flex-wrap items-center gap-3 sm:w-auto sm:shrink-0">
                    <Link
                      href={`/documents/review/${doc.id}`}
                      className="flex min-h-11 w-full items-center justify-center gap-2 rounded-lg bg-brand-blue-600 px-4 py-2 font-semibold text-white transition hover:bg-brand-blue-700 sm:w-auto"
                    >
                      <Eye className="w-4 h-4" />
                      {doc.has_storage_locator ? 'Review' : 'Review · file missing'}
                    </Link>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Unknown-status documents — arrived with a status the review
            workflow does not recognise (or no status at all). They are
            reviewable from their detail page; rows with no stored file can
            only be rejected, not approved. */}
        {unknownDocs.length > 0 && (activeStatus === 'all' || activeStatus === 'unknown') && (
          <div className="bg-white rounded-lg shadow-sm border p-6 mb-8">
            <h2 className="text-2xl font-bold text-black mb-4">
              Needs Attention — Unknown Status ({unknownDocs.length})
            </h2>
            <div className="space-y-3">
              {unknownDocs.map((doc) => (
                <div
                  key={doc.id}
                  className="flex flex-col items-stretch gap-4 rounded-lg border border-slate-300 bg-slate-50 p-4 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="flex min-w-0 flex-1 items-start gap-3">
                    {getStatusIcon(doc.review_status)}
                    <div className="min-w-0 flex-1">
                      <h3 className="break-words font-semibold text-black">{doc.file_name}</h3>
                      <p className="mt-1 break-words text-sm text-black">
                        {documentTypeLabel(doc.document_type)} •{' '}
                        {doc.profiles?.full_name ||
                          (doc.owner_type
                            ? doc.owner_type.replaceAll('_', ' ')
                            : 'Owner not linked')}
                        {doc.profiles?.role && ` (${doc.profiles.role})`} • Uploaded{' '}
                        {new Date(doc.created_at).toLocaleDateString()}
                      </p>
                      <p className="mt-1 text-sm text-slate-600">
                        {doc.has_storage_locator
                          ? 'Stored file available — open the detail page to approve or reject.'
                          : 'No file stored for this record — it can only be rejected.'}
                      </p>
                      {doc.application_id && (
                        <Link
                          href={`/applications/review/${doc.application_id}`}
                          className="text-sm text-brand-blue-700 underline"
                        >
                          Open linked application
                        </Link>
                      )}
                    </div>
                  </div>
                  <div className="flex w-full flex-wrap items-center gap-3 sm:w-auto sm:shrink-0">
                    <Link
                      href={`/documents/review/${doc.id}`}
                      className="flex min-h-11 w-full items-center justify-center gap-2 rounded-lg bg-brand-blue-600 px-4 py-2 font-semibold text-white transition hover:bg-brand-blue-700 sm:w-auto"
                    >
                      <Eye className="w-4 h-4" />
                      {doc.has_storage_locator ? 'Review' : 'Review · file missing'}
                    </Link>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* All Documents */}
        <div className="bg-white rounded-lg shadow-sm border p-6">
          <h2 className="text-2xl font-bold text-black mb-4">All Documents</h2>

          {/* Filter Tabs */}
          <div className="flex flex-wrap gap-2 mb-6 border-b">
            {[
              ['all', 'All', documents.length],
              ['pending', 'Pending', pendingDocs.length],
              ['approved', 'Approved', approvedDocs.length],
              ['rejected', 'Rejected', rejectedDocs.length],
              ['unknown', 'Unknown', unknownDocs.length],
            ].map(([status, label, count]) => (
              <Link
                key={String(status)}
                href={`${status === 'all' ? '/documents/review' : `/documents/review?status=${status}`}${includeQa ? `${status === 'all' ? '?' : '&'}includeQa=1` : ''}`}
                aria-current={activeStatus === status ? 'page' : undefined}
                className={`px-4 py-2 font-semibold ${activeStatus === status ? 'border-b-2 border-brand-blue-600 text-brand-blue-600' : 'text-black hover:text-brand-blue-700'}`}
              >
                {label} ({count})
              </Link>
            ))}
          </div>

          {visibleDocuments.length > 0 ? (
            <div className="space-y-3">
              {visibleDocuments.map((doc) => (
                <div
                  key={doc.id}
                  className="flex flex-col items-stretch gap-4 rounded-lg border p-4 transition hover:bg-slate-50 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="flex min-w-0 flex-1 items-start gap-3">
                    {getStatusIcon(doc.review_status)}
                    <div className="min-w-0 flex-1">
                      <h3 className="break-words font-semibold text-black">{doc.file_name}</h3>
                      <p className="mt-1 break-words text-sm text-black">
                        {documentTypeLabel(doc.document_type)} •{' '}
                        {doc.profiles?.full_name ||
                          (doc.owner_type
                            ? doc.owner_type.replaceAll('_', ' ')
                            : 'Owner not linked')}
                        {doc.profiles?.role && ` (${doc.profiles.role})`} • Uploaded{' '}
                        {new Date(doc.created_at).toLocaleDateString()}
                      </p>
                      {doc.application_id && (
                        <Link
                          href={`/applications/review/${doc.application_id}`}
                          className="text-sm text-brand-blue-700 underline"
                        >
                          Open linked application
                        </Link>
                      )}
                      {doc.status === 'rejected' && doc.rejection_reason && (
                        <p className="text-sm text-brand-red-600 mt-1">
                          <strong>Reason:</strong> {doc.rejection_reason}
                        </p>
                      )}
                    </div>
                  </div>
                  <div className="flex w-full flex-wrap items-center gap-3 sm:w-auto sm:shrink-0">
                    <span
                      className={`px-3 py-2 rounded-full text-xs font-semibold border ${getStatusBadge(doc.review_status)}`}
                    >
                      {doc.review_status.charAt(0).toUpperCase() + doc.review_status.slice(1)}
                    </span>
                    {doc.has_storage_locator ? (
                      <SecureDocumentLink documentId={doc.id} />
                    ) : (
                      <span className="text-slate-500 text-sm">No file</span>
                    )}
                    <Link
                      href={`/documents/review/${doc.id}`}
                      className="inline-flex min-h-11 flex-1 items-center justify-center rounded-lg bg-slate-200 px-4 py-2 font-semibold text-black transition hover:bg-slate-300 sm:flex-none"
                    >
                      Review
                    </Link>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="text-center py-12">
              <FileText className="w-16 h-16 text-slate-300 mx-auto mb-4" />
              <p className="text-black">No documents to review</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
