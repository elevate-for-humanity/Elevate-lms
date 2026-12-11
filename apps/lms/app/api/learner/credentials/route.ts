import { validateDocument } from '@/lib/uploads/document-validation';
import { randomUUID } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { getCredentialUploadPrograms } from '@/lib/credentials/eligible-programs';
import { getVerifiedUser } from '@/lib/auth/resolve-session';

const ALLOWED_TYPES = new Set(['prerequisite', 'exam_result']);
const ALLOWED_MIME = new Set(['application/pdf', 'image/jpeg', 'image/png', 'image/webp']);
const MAX_BYTES = 10 * 1024 * 1024;

export async function POST(request: NextRequest) {
  const limited = await applyRateLimit(request, 'strict');
  if (limited) return limited;
  const auth = await createClient();
  const verifiedSession = await getVerifiedUser(auth);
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
  if (!user) return NextResponse.json({ error: 'Not authenticated.' }, { status: 401 });

  const form = await request.formData();
  const uploadType = String(form.get('upload_type') || '');
  const file = form.get('file');
  if (!ALLOWED_TYPES.has(uploadType) || !(file instanceof File))
    return NextResponse.json({ error: 'Choose a supported credential and file.' }, { status: 400 });
  if (!ALLOWED_MIME.has(file.type) || file.size <= 0 || file.size > MAX_BYTES)
    return NextResponse.json({ error: 'Use a PDF, JPG, PNG, or WebP file up to 10 MB.' }, { status: 400 });

  const db = await requireAdminClient();
  // Lowercased before the resolver comparison: the old enrollment lookup was
  // a database uuid comparison (case-insensitive); the resolver compares in
  // JS, so normalize to keep the same acceptance set.
  const programId = String(form.get('program_id') || '').toLowerCase();
  if (!/^[0-9a-f-]{36}$/i.test(programId))
    return NextResponse.json({ error: 'Choose one of your enrolled programs.' }, { status: 400 });
  // Eligibility follows the shared resolver (lib/credentials/eligible-programs):
  // a non-revoked program enrollment, OR a non-revoked course enrollment in a
  // course that belongs to the program. Course-only learners who passed a
  // credential through their course can submit its evidence; everyone else
  // still gets the same 403.
  const { programs: eligiblePrograms, error: eligibilityError } =
    await getCredentialUploadPrograms(db, user.id);
  if (!eligiblePrograms.some((program) => program.id === programId)) {
    if (eligibilityError) return NextResponse.json({ error: 'Enrollment could not be verified.' }, { status: 503 });
    return NextResponse.json({ error: 'An active enrollment in the selected program is required.' }, { status: 403 });
  }

  const credentialId = String(form.get('credential_id') || '');
  if (credentialId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(credentialId))
    return NextResponse.json({ error: 'Invalid credential selection.' }, { status: 400 });
  if (credentialId) {
    const { data: credential, error: credentialError } = await db.from('credential_registry')
      .select('id').eq('id', credentialId).maybeSingle();
    if (credentialError || !credential) return NextResponse.json({error:'Credential is not in the approved catalog.'},{status:400});
  }
  const validated = await validateDocument(file, 'credential');
  if (validated.error || !validated.extension) return NextResponse.json({ error: validated.error }, { status: 400 });
  const extension = validated.extension;
  const path = `${user.id}/${programId}/${uploadType}/${randomUUID()}.${extension}`;
  const { error: storageError } = await db.storage.from('credential-uploads').upload(path, file, { contentType: file.type, upsert: false });
  if (storageError) return NextResponse.json({ error: 'The protected credential file could not be uploaded.' }, { status: 500 });

  const { data, error } = await db.from('student_credential_uploads').insert({
    user_id: user.id,
    program_id: programId,
    upload_type: uploadType,
    credential_id: credentialId || null,
    storage_bucket: 'credential-uploads',
    storage_path: path,
    original_filename: file.name,
    // Standing behavior (Elizabeth, 2026-11-26): the file passed content
    // validation and is stored, so it is approved on arrival — no
    // review-queue hold. Invalid files are rejected above with a 400
    // before anything is stored.
    verification_status: 'approved',
    notes: 'Upload accepted after file validation.',
  }).select('id,upload_type,verification_status,created_at').single();
  if (error) {
    await db.storage.from('credential-uploads').remove([path]);
    return NextResponse.json({ error: 'The credential record could not be saved.' }, { status: 500 });
  }
  return NextResponse.json({ upload: data }, { status: 201 });
}

