import { readFileSync } from 'node:fs';
import {
  isNonReviewDocumentRecord,
  normalizeDocumentReviewStatus,
  resolveDocumentStorageLocator,
  SYSTEM_GENERATED_DOCUMENT_TYPES,
} from '../../lib/admin/document-record';

const reviewPage = readFileSync('apps/admin/app/documents/review/page.tsx', 'utf8');
const reviewForm = readFileSync('components/admin/DocumentReviewForm.tsx', 'utf8');
const reviewRoute = readFileSync('apps/admin/app/api/admin/documents/review/route.ts', 'utf8');
const migration = readFileSync(
  'supabase/migrations/20261203160000_review_legacy_document_statuses.sql',
  'utf8',
);
const authorizationsRoute = readFileSync(
  'apps/admin/app/api/admin/billing/authorizations/[id]/route.ts',
  'utf8',
);
const authorizationActions = readFileSync(
  'apps/admin/app/billing/subscriptions/AuthorizationActions.tsx',
  'utf8',
);
const subscriptionsPage = readFileSync(
  'apps/admin/app/billing/subscriptions/page.tsx',
  'utf8',
);

describe('unknown-status documents can be actioned', () => {
  it('normalizes the known review statuses and leaves the rest unknown', () => {
    expect(normalizeDocumentReviewStatus('pending')).toBe('pending');
    expect(normalizeDocumentReviewStatus('submitted')).toBe('pending');
    expect(normalizeDocumentReviewStatus('uploaded')).toBe('pending');
    expect(normalizeDocumentReviewStatus('approved')).toBe('approved');
    expect(normalizeDocumentReviewStatus('accepted')).toBe('approved');
    expect(normalizeDocumentReviewStatus('rejected')).toBe('rejected');
    expect(normalizeDocumentReviewStatus('active')).toBe('unknown');
    expect(normalizeDocumentReviewStatus(null)).toBe('unknown');
    expect(normalizeDocumentReviewStatus('')).toBe('unknown');
  });

  it('keeps system-generated outputs out of the learner review queue', () => {
    expect(isNonReviewDocumentRecord({ document_type: 'grant_prefill_docx' })).toBe(true);
    expect(isNonReviewDocumentRecord({ document_type: 'grant_prefill_pdf' })).toBe(true);
    expect(isNonReviewDocumentRecord({ document_type: 'minority_certification_docx' })).toBe(true);
    expect(isNonReviewDocumentRecord({ document_type: 'minority_certification_pdf' })).toBe(true);
    expect(isNonReviewDocumentRecord({ document_type: 'admin-documents' })).toBe(true);
    expect(isNonReviewDocumentRecord({ document_type: 'government_id' })).toBe(false);
    expect(isNonReviewDocumentRecord({ document_type: null })).toBe(false);
    expect(SYSTEM_GENERATED_DOCUMENT_TYPES.size).toBeGreaterThan(0);
  });

  it('still resolves a stored file from a relative file_path', () => {
    expect(
      resolveDocumentStorageLocator({ file_path: 'abc/def.pdf', metadata: {} }),
    ).toEqual({ bucket: 'documents', path: 'abc/def.pdf' });
    expect(resolveDocumentStorageLocator({ file_path: null, file_url: null })).toBeNull();
    // An expired signed URL is not a locator; the relative path is.
    expect(
      resolveDocumentStorageLocator({
        file_path: 'abc/def.pdf',
        file_url: 'https://example.com/signed?token=old',
      }),
    ).toEqual({ bucket: 'documents', path: 'abc/def.pdf' });
  });

  it('surfaces unknown documents in the review queue instead of hiding them', () => {
    expect(reviewPage).toContain('isNonReviewDocumentRecord');
    expect(reviewPage).toContain("['unknown', 'Unknown', unknownDocs.length]");
    expect(reviewPage).toContain('Needs Attention — Unknown Status');
    expect(reviewPage).toContain('System files excluded');
  });

  it('links the review queue to the recurring-payment release queue', () => {
    expect(reviewPage).toContain('Recurring-payment releases awaiting review');
    expect(reviewPage).toContain("from('billing_migration_authorizations')");
    expect(reviewPage).toContain(".eq('status', 'submitted')");
    expect(reviewPage).toContain('/billing/subscriptions');
  });

  it('lets staff review an unknown-status document when a file exists', () => {
    expect(reviewForm).toContain(
      "document.status === 'pending' || document.status === 'unknown'",
    );
    expect(reviewForm).toContain("action === 'approve' && !docUrl");
    expect(reviewForm).not.toContain("No review decision recorded.");
  });

  it('only gates approval on the stored file, not rejection', () => {
    expect(reviewRoute).toContain("if (action === 'approve')");
    expect(reviewRoute).toContain("'review_document_with_audit'");
  });

  it('backfills file-backed legacy rows to pending and widens the review RPC', () => {
    expect(migration).toContain("set status = 'pending'");
    expect(migration).toContain("status not in (");
    expect(migration).toContain('review_document_with_audit');
    expect(migration).toContain(
      "status not in ('approved', 'accepted', 'verified', 'rejected', 'denied')",
    );
    expect(migration).toContain('document was not found or was already reviewed');
  });
});

describe('recurring-payment release review is workable from the admin', () => {
  it('serves the signed release for review before approval', () => {
    expect(authorizationsRoute).toContain('export async function GET');
    expect(authorizationsRoute).toContain('getAdminDocumentUrlByPath');
    expect(authorizationsRoute).toContain('billing_authorization_review');
  });

  it('links a matching schedule instead of failing approval with a dead end', () => {
    expect(authorizationsRoute).toContain('customer_external_key');
    expect(authorizationsRoute).toContain('No single matching billing schedule was found');
  });

  it('shows the release, the schedule-link state, and the submitted date', () => {
    expect(authorizationActions).toContain('View release');
    expect(authorizationActions).toContain('No schedule linked');
    expect(subscriptionsPage).toContain('billing_schedule_id');
    expect(subscriptionsPage).toContain('No schedule linked');
    expect(subscriptionsPage).toContain('Submitted');
  });
});
