const ADMIN_DOCUMENT_BUCKETS = new Set([
  'documents',
  'enrollment-documents',
  'program-holder-documents',
  'provider-documents',
  'shop-onboarding',
  'apprentice-uploads',
  'tax-documents',
]);

type DocumentStorageFields = {
  file_path?: unknown;
  file_url?: unknown;
  storage_path?: unknown;
  metadata?: unknown;
};

export function resolveDocumentStorageLocator(
  document: DocumentStorageFields,
): { bucket: string; path: string } | null {
  const metadata =
    document.metadata && typeof document.metadata === 'object' && !Array.isArray(document.metadata)
      ? (document.metadata as Record<string, unknown>)
      : {};
  const configuredBucket =
    typeof metadata.storage_bucket === 'string' ? metadata.storage_bucket.trim() : '';
  if (configuredBucket && !ADMIN_DOCUMENT_BUCKETS.has(configuredBucket)) return null;
  const bucket = configuredBucket || 'documents';

  const candidates = [
    document.file_path,
    document.storage_path,
    metadata.storage_path,
    document.file_url,
  ];
  for (const candidate of candidates) {
    if (typeof candidate !== 'string') continue;
    let path = candidate.trim();
    if (!path || /^https?:\/\//i.test(path) || path.startsWith('/') || path.includes('..'))
      continue;
    if (path.startsWith(`${bucket}/`)) path = path.slice(bucket.length + 1);
    if (path) return { bucket, path };
  }
  return null;
}

export const pendingDocumentStatuses = ['pending', 'pending_review', 'submitted', 'uploaded'];

/**
 * Document types that are system-generated outputs, not learner uploads
 * awaiting verification. The SAM/minority-certification prefill routes and
 * the admin Document Center write these rows into the same `documents`
 * table with status 'active' (the Document Center's "current file"
 * semantic). They must never surface in the learner review queue as
 * "Unknown" — staff cannot approve a generated grant PDF as a learner
 * identity document, and the rows have no review workflow.
 */
export const SYSTEM_GENERATED_DOCUMENT_TYPES = new Set([
  'grant_prefill_docx',
  'grant_prefill_pdf',
  'minority_certification_docx',
  'minority_certification_pdf',
  'admin-documents',
]);

export function isNonReviewDocumentRecord(doc: { document_type?: string | null }): boolean {
  return typeof doc.document_type === 'string'
    ? SYSTEM_GENERATED_DOCUMENT_TYPES.has(doc.document_type.trim().toLowerCase())
    : false;
}

export function normalizeDocumentReviewStatus(
  status: unknown,
): 'pending' | 'approved' | 'rejected' | 'unknown' {
  const value = typeof status === 'string' ? status.trim().toLowerCase() : '';
  if (pendingDocumentStatuses.includes(value)) return 'pending';
  if (['approved', 'accepted', 'verified'].includes(value)) return 'approved';
  if (['rejected', 'denied'].includes(value)) return 'rejected';
  return 'unknown';
}

/** Explicit synthetic identities stay available for QA without entering the learner queue. */
export function isQaDocumentRecord(doc: {
  file_name?: string | null;
  profiles?: { full_name?: string | null; email?: string | null } | null;
}): boolean {
  const fields = [doc.file_name, doc.profiles?.full_name, doc.profiles?.email].filter(Boolean);
  return (
    fields.some((value) => /(^|[\s_.-])(qa|test|synthetic)([\s_.-]|$)/i.test(String(value))) ||
    /^(Final|Upload) Tester$/i.test(doc.profiles?.full_name?.trim() ?? '')
  );
}
