import { internalFetch } from '@/lib/api/internal-fetch';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { withErrorHandling, APIErrors } from '@/lib/api';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { NextRequest, NextResponse } from 'next/server';
import { auditLog, AuditAction, AuditEntity } from '@/lib/logging/auditLog';
import { getVerifiedUser } from '@/lib/auth/resolve-session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const MAX_BYTES = 10 * 1024 * 1024;
const ALLOWED_MIME_TYPES = new Set(['application/pdf', 'image/jpeg', 'image/png', 'image/webp']);
const EMPLOYER_DOCUMENT_TYPES = new Set([
  'coi_general_liability',
  'coi_workers_comp',
  'business_license',
  'ein_verification',
  'employer_mou',
  'supervisor_designation',
  'worksite_verification',
  'nda_noncompete',
  'employer_handbook',
]);
const EMPLOYER_ROLES = new Set(['employer', 'admin', 'super_admin', 'org_admin']);

export const POST = withErrorHandling(async (request: NextRequest) => {
  const rateLimited = await applyRateLimit(request, 'api');
  if (rateLimited) return rateLimited;

  const supabase = await createClient();
  const db = await requireAdminClient();

  const verifiedSession2 = await getVerifiedUser(supabase);
  if (verifiedSession2.status === 'verification_unavailable') {
    throw new Error('AUTH_VERIFICATION_UNAVAILABLE');
  }
  const user = verifiedSession2.user;
  const authError = verifiedSession2.error;
  if (authError || !user) throw APIErrors.unauthorized();

  const formData = await request.formData();
  const file = formData.get('file') as File;
  const rawDocumentType = String(
    formData.get('documentType') || formData.get('document_type') || '',
  ).trim();
  const metadata = formData.get('metadata') as string;

  if (!file || !rawDocumentType) {
    throw APIErrors.badRequest('File and document type are required');
  }

  if (
    !(file instanceof File) ||
    file.size <= 0 ||
    file.size > MAX_BYTES ||
    !ALLOWED_MIME_TYPES.has(file.type)
  ) {
    throw APIErrors.badRequest('Upload a PDF, JPG, PNG, or WebP file up to 10 MB');
  }

  const { data: actorProfile } = await db
    .from('profiles')
    .select('role')
    .eq('id', user.id)
    .maybeSingle();
  if (!actorProfile?.role) throw APIErrors.forbidden();
  if (EMPLOYER_DOCUMENT_TYPES.has(rawDocumentType) && !EMPLOYER_ROLES.has(actorProfile.role)) {
    throw APIErrors.forbidden('Employer portal access is required');
  }

  // Preserve the document's real type. Mapping known types (resume,
  // income/residency proof, employer documents) to 'other' stranded uploads
  // in silent pending with no requirement they could ever satisfy — the
  // 2026-12-10 upload dead end. Only genuinely unknown types become 'other',
  // and those surface to staff for typing below.
  const TYPE_ALIASES: Record<string, string> = {
    income_proof: 'income_verification',
    residency_proof: 'proof_of_residency',
  };
  const normalizedType = TYPE_ALIASES[rawDocumentType] || rawDocumentType;
  const documentType = /^[a-z][a-z0-9_-]{0,127}$/.test(normalizedType) ? normalizedType : 'other';
  const needsStaffTyping = documentType === 'other';
  const isEmployerDocument = EMPLOYER_DOCUMENT_TYPES.has(rawDocumentType);

  const fileExt = file.name.split('.').pop()?.toLowerCase() ?? '';
  const normalizedExt = fileExt || 'bin';
  const fileName = `${user.id}/${documentType}/${Date.now()}.${normalizedExt}`;

  const { error: uploadError } = await db.storage.from('documents').upload(fileName, file, {
    contentType: file.type,
    upsert: false,
  });

  if (uploadError) throw APIErrors.internal('Your file did not upload. Nothing was saved — check your connection and try again.');

  let parsedMetadata: Record<string, unknown> = {};
  if (metadata) {
    try {
      const parsed = JSON.parse(metadata);
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
        throw APIErrors.badRequest('Metadata must be a valid JSON object');
      }
      parsedMetadata = parsed as Record<string, unknown>;
    } catch (parseError) {
      await db.storage.from('documents').remove([fileName]);
      if (parseError instanceof SyntaxError) {
        throw APIErrors.badRequest('Invalid JSON format');
      }
      throw parseError;
    }
  }

  // Link the enrollment when the caller names one the uploader owns, so the
  // requirement sync can project this document onto their checklist.
  let enrollmentId: string | null = null;
  const claimedEnrollment = String(parsedMetadata.enrollment_id || '');
  if (/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/.test(claimedEnrollment)) {
    const { data: owned } = await db.from('program_enrollments').select('id').eq('id', claimedEnrollment)
      .or(`user_id.eq.${user.id},student_id.eq.${user.id}`).maybeSingle();
    if (owned) enrollmentId = owned.id;
  }
  // Standing rule (Elizabeth, 2026-11-26): a document that is present and
  // uploaded is approved on arrival — never silent pending. Employer
  // onboarding documents follow the same rule (owner ruling, Dec 30,
  // 2026: employer approval is automatic end to end; no admin review
  // step). A document a human later finds wrong or unreadable is a staff
  // exception handled after the fact through the review route — it never
  // holds the employer's activation hostage.
  const autoApproved = true;
  const nowIso = new Date().toISOString();
  const { data: document, error: dbError } = await db
    .from('documents')
    .insert({
      user_id: user.id,
      enrollment_id: enrollmentId,
      document_type: documentType,
      file_name: file.name,
      file_size: file.size,
      file_url: null,
      file_path: fileName,
      mime_type: file.type,
      status: autoApproved ? 'approved' : 'pending_review',
      verification_status: autoApproved ? 'approved' : 'pending',
      verified: autoApproved,
      verified_at: autoApproved ? nowIso : null,
      verification_notes: autoApproved ? 'Auto-approved on arrival (present + uploaded = approved).' : null,
      file_size_bytes: file.size,
      storage_path: fileName,
      uploaded_by: user.id,
      metadata: { ...parsedMetadata, original_type: rawDocumentType, ...(needsStaffTyping ? { needs_staff_typing: true } : {}) },
    })
    .select()
    .maybeSingle();

  if (dbError || !document) {
    await db.storage.from('documents').remove([fileName]);
    throw APIErrors.internal('Your file uploaded but its record could not be saved, so nothing was kept. Please try again.');
  }

  await auditLog({
    actorId: user.id,
    actorRole: 'student',
    action: AuditAction.DOCUMENT_UPLOADED,
    entity: AuditEntity.DOCUMENT,
    entityId: document.id,
    metadata: {
      document_type: documentType,
      file_extension: file.name.split('.').pop() || 'unknown',
      file_size: file.size,
      mime_type: file.type,
    },
  });

  if (needsStaffTyping) {
    // 'other' must never sit silent: staff get a typing work item while the
    // student's document already counts as saved and approved.
    const { error: typingError } = await db.from('review_queue').insert({
      queue_type: 'document_review', subject_type: 'document', subject_id: document.id,
      reasons: ['document_type_needs_staff_typing'], entity_type: 'document', entity_id: document.id,
      review_type: 'document_typing', priority: 5, status: 'open',
      failed_rules: 'document_type_needs_staff_typing', system_recommendation: 'staff_typing_required',
      context: { document_id: document.id, original_type: rawDocumentType, storage_path: fileName },
      created_at: nowIso,
    });
    if (typingError) console.error('[documents/upload] staff typing item failed', typingError.message);
  }

  // Employer image documents are approved on arrival like everything
  // else, but if no text can be extracted the file may be unreadable —
  // that is a staff exception (queued below), never a block: the
  // document still counts, and staff follow up after the fact.
  let employerImageUnreadable = false;
  if (file.type.startsWith('image/')) {
    try {
      const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || process.env.URL || '';
      const ocrForm = new FormData();
      ocrForm.append('file', file);
      ocrForm.append('documentType', documentType);
      ocrForm.append('programContext', 'learner');

      const ocrRes = await internalFetch(`${siteUrl}/api/ocr/extract`, {
        method: 'POST',
        body: ocrForm,
      });

      if (ocrRes.ok) {
        const ocrData = await ocrRes.json();
        if (isEmployerDocument && !String(ocrData.rawText || '').trim()) {
          employerImageUnreadable = true;
        }
        try {
          await db
            .from('documents')
            .update({ ocr_text: ocrData.rawText || null })
            .eq('id', document.id);
        } catch {
          // OCR persistence is non-fatal.
        }
      } else if (isEmployerDocument) {
        employerImageUnreadable = true;
      }
    } catch {
      // Document remains available for manual review.
      if (isEmployerDocument) employerImageUnreadable = true;
    }
  }

  if (employerImageUnreadable) {
    const { error: exceptionError } = await db.from('review_queue').insert({
      queue_type: 'document_review', subject_type: 'document', subject_id: document.id,
      reasons: ['employer_document_no_text_extracted'], entity_type: 'document', entity_id: document.id,
      review_type: 'employer_document_exception', priority: 5, status: 'open',
      failed_rules: 'employer_document_no_text_extracted', system_recommendation: 'staff_exception_review',
      context: { document_id: document.id, document_type: documentType, storage_path: fileName, note: 'Employer document auto-approved on arrival; no text could be extracted, so staff review it as an exception. It does not block activation.' },
      created_at: nowIso,
    });
    if (exceptionError) console.error('[documents/upload] employer document exception item failed', exceptionError.message);
  }

  try {
    const { data: profile } = await supabase
      .from('profiles')
      .select('role')
      .eq('id', user.id)
      .maybeSingle();

    if (profile?.role === 'employer') {
      const { tryAutoActivate } = await import('@/lib/employer/check-onboarding-complete');
      await tryAutoActivate(db, user.id);
    }
  } catch {
    // Activation check is non-fatal for document upload.
  }

  return NextResponse.json({ success: true, document, verification_status: autoApproved ? 'approved' : 'pending_review', message: autoApproved ? 'Saved and approved.' : 'Saved. Staff review is next.' });
});

export const GET = withErrorHandling(async (request: NextRequest) => {
  const rateLimited = await applyRateLimit(request, 'api');
  if (rateLimited) return rateLimited;

  const supabase = await createClient();
  const verifiedSession = await getVerifiedUser(supabase);
  if (verifiedSession.status === 'verification_unavailable') {
    throw new Error('AUTH_VERIFICATION_UNAVAILABLE');
  }
  const user = verifiedSession.user;
  const authError = verifiedSession.error;
  if (authError || !user) throw APIErrors.unauthorized();

  const { searchParams } = new URL(request.url);
  const documentType = searchParams.get('type');
  const status = searchParams.get('status');

  let query = supabase
    .from('documents')
    .select('*')
    .eq('user_id', user.id)
    .order('created_at', { ascending: false });

  if (documentType) query = query.eq('document_type', documentType);
  if (status) query = query.eq('status', status);

  const { data: documents, error } = await query;
  if (error) throw APIErrors.internal('Failed to fetch documents');

  return NextResponse.json({ success: true, documents });
});
