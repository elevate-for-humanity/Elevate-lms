import { isBlockedExternalTraining } from '@/lib/curriculum/external-training-policy.mjs';
import { NextRequest, NextResponse } from 'next/server';
import { apiAuthGuard } from '@/lib/admin/guards';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { safeError, safeDbError } from '@/lib/api/safe-error';
import { applyRateLimit } from '@/lib/api/withRateLimit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ program: string; courseId: string }> },
) {
  const rateLimited = await applyRateLimit(request, 'api');
  if (rateLimited) return rateLimited;

  const auth = await apiAuthGuard(request);
  if (auth.error) return auth.error;

  const { program: slug, courseId } = await params;

  // Resolve slug → program id
  const db = await createClient();
  const { data: program, error: progErr } = await db
    .from('programs')
    .select('id')
    .eq('slug', slug)
    .maybeSingle();

  if (progErr) return safeDbError(progErr, 'Program lookup failed');
  if (!program) return safeError('Program not found', 404);

  const programId = program.id;
  const adminDb = await requireAdminClient();

  // Verify the external course belongs to this program and allows manual completion
  const { data: course, error: lookupErr } = await adminDb
    .from('program_external_courses')
    .select('*')
    .eq('id', courseId)
    .eq('program_id', programId)
    .eq('is_active', true)
    .maybeSingle();

  if (lookupErr) return safeDbError(lookupErr, 'Lookup failed');
  if (!course || isBlockedExternalTraining(course)) return safeError('External course not found', 404);
  if (!course.manual_completion_enabled) {
    return safeError('Manual completion not enabled for this course', 403);
  }

  const previous = await adminDb.from('external_course_completions')
    .select('id,approved_at,certificate_url').eq('external_course_id', courseId)
    .eq('user_id', auth.id).eq('program_id', programId).maybeSingle();
  if (previous.error) return safeDbError(previous.error, 'Could not verify prior submission');
  if (previous.data?.approved_at) return safeError('This credential has already been approved', 409);

  // Accept multipart (file upload) or JSON (self-attest with no file)
  let certificateUrl: string | undefined;
  let certificateKey: string | undefined;
  const contentType = request.headers.get('content-type') ?? '';

  if (contentType.includes('multipart/form-data')) {
    const formData = await request.formData();
    const file = formData.get('file') as File | null;

    if (!file) return safeError('No file provided', 400);

    const allowed = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];
    if (!allowed.includes(file.type)) {
      return safeError('File must be PDF, JPEG, PNG, or WebP', 400);
    }
    if (file.size > 10 * 1024 * 1024) {
      return safeError('File exceeds 10 MB limit', 400);
    }

    const ext = file.type === 'image/jpeg' ? 'jpg' : file.type.split('/')[1];
    const storagePath = `external-course-certs/${auth.id}/${courseId}/${crypto.randomUUID()}.${ext}`;
    const bucket = db.storage.from('documents');
    const { data: upload, error: uploadErr } = await bucket.upload(storagePath, file, {
      contentType: file.type, upsert: false,
    });
    if (uploadErr) return safeDbError(uploadErr, 'File upload failed');
    const { data: signed, error: signError } = await bucket.createSignedUrl(upload.path, 600);
    if (signError || !signed?.signedUrl) return safeError('Could not verify uploaded evidence', 503);
    certificateKey = upload.path;
    certificateUrl = signed.signedUrl;
  }

  const fields = {
    completed_at: new Date().toISOString(),
    ...(certificateKey ? { certificate_url: certificateKey, rejection_reason: null } : {}),
  };
  const ledger = adminDb.from('external_course_completions');
  const mutation = previous.data
    ? ledger.update(fields).eq('id', previous.data.id).eq('user_id', auth.id)
        .eq('external_course_id', courseId).eq('program_id', programId).is('approved_at', null)
    : ledger.insert({ ...fields, user_id: auth.id, external_course_id: courseId, program_id: programId });
  const { data: saved, error } = await mutation.select('id').maybeSingle();
  if (!error && !saved) return safeError('Credential changed. Refresh to check its status.', 409);

  if (error) return safeDbError(error, 'Failed to record completion');

  return NextResponse.json({ ok: true, certificate_url: certificateUrl ?? null });
}
