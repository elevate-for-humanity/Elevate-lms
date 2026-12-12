import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { setAuditContext } from '@/lib/audit-context';
import { learnerDocumentApplies } from '@/lib/apprenticeship/document-checklist';
import { getVerifiedUser } from '@/lib/auth/resolve-session';

const ALLOWED = new Set(['application/pdf','image/jpeg','image/png','image/webp']);
export async function POST(req: NextRequest) {
  const limited = await applyRateLimit(req, 'api'); if (limited) return limited;
  const supabase = await createClient();
  const verifiedSession = await getVerifiedUser(supabase);
  if (verifiedSession.status === 'verification_unavailable') {
    return NextResponse.json(
      {
        error: 'AUTH_PROVIDER_UNAVAILABLE',
        message: 'Authentication verification is temporarily unavailable. Retry shortly.',
      },
      { status: 503, headers: { 'Retry-After': '30' } },
    );
  }
  const user = verifiedSession.user;
  if (!user) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  const form = await req.formData();
  const requirementId = String(form.get('requirement_id') || '');
  const file = form.get('file');
  if (!requirementId || !(file instanceof File)) return NextResponse.json({ error: 'Requirement and file are required' }, { status: 400 });
  if (!ALLOWED.has(file.type) || file.size <= 0 || file.size > 10 * 1024 * 1024) return NextResponse.json({ error: 'Use a non-empty PDF, JPG, PNG, or WebP file up to 10 MB' }, { status: 400 });
  const { data: requirement, error: requirementError } = await supabase.from('enrollment_requirements').select('id,enrollment_id,status,requirement_type,title').eq('id', requirementId).maybeSingle();
  if (requirementError) return NextResponse.json({ error: 'Document service unavailable' }, { status: 503 });
  if (!requirement) return NextResponse.json({ error: 'Requirement not found' }, { status: 404 });
  const { data: ownedEnrollment, error: enrollmentError } = await supabase
    .from('program_enrollments')
    .select('id,program_slug,programs(slug)')
    .eq('id', requirement.enrollment_id)
    .is('revoked_at', null)
    .or(`user_id.eq.${user.id},student_id.eq.${user.id}`)
    .maybeSingle();
  if (enrollmentError) return NextResponse.json({ error: 'Document service unavailable' }, { status: 503 });
  if (!ownedEnrollment) return NextResponse.json({ error: 'Requirement not found' }, { status: 404 });
  const program = Array.isArray(ownedEnrollment.programs) ? ownedEnrollment.programs[0] : ownedEnrollment.programs;
  if (requirement.status === 'not_applicable' || !learnerDocumentApplies(requirement.requirement_type, {
    programSlug: program?.slug || ownedEnrollment.program_slug, fundingDocumentsApply: false,
  })) return NextResponse.json({ error: 'This document is not an upload for your enrollment' }, { status: 400 });
  if (requirement.status === 'verified') return NextResponse.json({ error: 'This requirement is already verified. Contact staff to replace it.' }, { status: 409 });
  if (!new Set(['government_id','high_school_diploma','hs_diploma_or_ged','identity','photo_id','proof_of_address','proof_of_residency','proof_of_age','social_security_card','ssn_card','income_verification','resume','eligibility','funding','program']).has(requirement.requirement_type)) return NextResponse.json({ error: 'This requirement does not accept document uploads' }, { status: 400 });
  const admin = await requireAdminClient();
  if (!admin) return NextResponse.json({ error: 'Document service unavailable' }, { status: 503 });
  await setAuditContext(admin, { systemActor: 'learner_document_upload' });
  // Owner rule (2026-11-26, reaffirmed 2026-12-10): student documents are
  // AUTOMATICALLY APPROVED when present + uploaded; unreadable files surface
  // as staff exceptions, never silent pending. Save the file and write the
  // documents row approved — the sync trigger
  // (20261208191600_sync_enrollment_requirements_from_documents) verifies the
  // requirement row and stamps documents_submitted_at from that write.
  //
  // No inline OCR on this path. The previous implementation awaited an
  // OCR worker's extraction before saving anything; the worker hangs in the
  // production container, so every learner requirement upload died as a
  // plain-text 503 and no file or record ever landed (proven live
  // 2026-12-10: JPEG and PDF uploads 503, zero audit/review rows ever).
  // Extraction stays asynchronous via extraction_status.
  const extension = file.name.split('.').pop()?.toLowerCase().replace(/[^a-z0-9]/g, '') || 'bin';
  const path = `${user.id}/${requirementId}/${crypto.randomUUID()}.${extension}`;
  const { error: uploadError } = await admin.storage.from('documents').upload(path, file, { contentType: file.type, upsert: false });
  if (uploadError) return NextResponse.json({ error: 'Your file did not upload. Nothing was saved — check your connection and try again.' }, { status: 500 });
  // Standing rule (Elizabeth, 2026-11-26): a document that is present and
  // uploaded is approved on arrival — no review-queue hold, never silent
  // pending. Register the documents row first so the file in storage always
  // has its record; on failure remove the object and tell the student
  // plainly that nothing was saved. Extraction is asynchronous
  // (extraction_status) — never inline OCR on this path.
  const now = new Date().toISOString();
  const { data: document, error: documentError } = await admin.from('documents').insert({
    user_id: user.id, enrollment_id: requirement.enrollment_id, requirement_id: requirementId,
    document_type: requirement.requirement_type, file_name: file.name, file_size: file.size,
    file_size_bytes: file.size, file_url: null, file_path: path, storage_path: path,
    mime_type: file.type, status: 'approved', verification_status: 'approved', verified: true,
    verified_at: now, reviewed_at: now,
    verification_notes: 'Auto-approved on arrival (present + uploaded = approved).',
    extraction_status: 'pending',
    uploaded_by: user.id,
    metadata: { enrollment_id: requirement.enrollment_id, requirement_id: requirementId, storage_bucket: 'documents', storage_path: path },
  }).select('id').maybeSingle();
  if (documentError || !document) { await admin.storage.from('documents').remove([path]); return NextResponse.json({ error: 'Your file uploaded but its record could not be saved, so nothing was kept. Please try again.' }, { status: 500 }); }
  const { data: savedRequirement, error: updateError } = await admin.from('enrollment_requirements').update({ evidence_url: path, status: 'verified', completed_at: now, updated_at: now }).eq('id', requirementId).eq('enrollment_id', requirement.enrollment_id).not('status', 'in', '(verified,not_applicable)').select('id').maybeSingle();
  if (updateError) return NextResponse.json({ error: 'Your document is saved and approved, but the checklist could not be updated. Contact staff — do not upload it again.' }, { status: 500 });
  if (!savedRequirement) {
    // The documents insert fires the sync trigger (20261208191600), which
    // verifies the requirement before this guarded update runs, so the
    // update legitimately matches zero rows. That is success, not failure —
    // proven live 2026-12-11: every learner upload 500'd after saving.
    const { data: current } = await admin.from('enrollment_requirements').select('status').eq('id', requirementId).maybeSingle();
    if (current?.status !== 'verified') return NextResponse.json({ error: 'Your document is saved and approved, but the checklist could not be updated. Contact staff — do not upload it again.' }, { status: 500 });
  }
  const { error: auditError } = await admin.from('audit_logs').insert({
    action: 'learner_document_auto_approved',
    target_type: 'enrollment_requirement',
    target_id: requirementId,
    actor_id: user.id,
    metadata: { enrollment_id: requirement.enrollment_id, requirement_title: requirement.title,
      storage_path: path, document_id: document.id, verification_status: 'approved' },
    created_at: now,
  });
  if (auditError) console.error('[learner/documents] audit log failed', auditError.message);
  return NextResponse.json({ success: true, verification_status: 'approved', document_id: document.id, message: 'Saved and approved.' });
}

