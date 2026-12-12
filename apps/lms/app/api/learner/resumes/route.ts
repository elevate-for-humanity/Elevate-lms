import { randomUUID } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { validateDocument } from '@/lib/uploads/document-validation';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { mergeResume, parseResumeText } from '@/lib/career/resume-import';

export async function GET() {
  const auth = await createClient();
  const verifiedSession2 = await getVerifiedUser(auth);
  if (verifiedSession2.status === 'verification_unavailable') {
    return NextResponse.json(
      {
        error: 'AUTH_PROVIDER_UNAVAILABLE',
        message: 'Authentication verification is temporarily unavailable. Retry shortly.',
      },
      { status: 503, headers: { 'Retry-After': '30' } },
    );
  }
  const user = verifiedSession2.user;
  if (!user) return NextResponse.json({ error: 'Sign in to view resumes.' }, { status: 401 });
  const db = await requireAdminClient();
  const { data, error } = await db.from('documents').select('id,file_name,created_at')
    .eq('user_id', user.id).contains('metadata', { original_type: 'resume' }).order('created_at', { ascending: false });
  if (error) return NextResponse.json({ error: 'Resumes could not be loaded.' }, { status: 503 });
  return NextResponse.json({ resumes: data });
}

export async function POST(req: NextRequest) {
  const limited = await applyRateLimit(req, 'strict');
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
  if (!user) return NextResponse.json({ error: 'Sign in to upload a resume.' }, { status: 401 });
  const form = await req.formData();
  const file = form.get('file');
  if (!(file instanceof File)) return NextResponse.json({ error: 'Choose your resume.' }, { status: 400 });
  const validated = await validateDocument(file, 'resume');
  if (validated.error || !validated.extension) return NextResponse.json({ error: validated.error }, { status: 400 });
  const db = await requireAdminClient();
  const path = `${user.id}/resumes/${randomUUID()}.${validated.extension}`;
  const { error: storageError } = await db.storage.from('documents').upload(path, file, { contentType: file.type, upsert: false });
  if (storageError) return NextResponse.json({ error: 'Your resume could not be uploaded.' }, { status: 500 });
  const { data, error } = await db.from('documents').insert({ user_id: user.id, uploaded_by: user.id,
    document_type: 'other', file_name: file.name, file_size: file.size, mime_type: file.type,
    file_path: path, status: 'pending', verification_status: 'pending',
    metadata: { original_type: 'resume', storage_bucket: 'documents', storage_path: path },
  }).select('id,file_name,created_at').single();
  if (error) {
    await db.storage.from('documents').remove([path]);
    return NextResponse.json({ error: 'Your resume record could not be saved.' }, { status: 500 });
  }
  // Elizabeth 2026-12-12: uploading a resume adds onto the builder resume.
  // Parse + merge; a parse failure never fails the upload itself.
  let merged: ReturnType<typeof mergeResume>['added'] | null = null;
  try {
    const bytes = Buffer.from(await file.arrayBuffer());
    let text = '';
    if (validated.extension === 'pdf') {
      const { PDFParse } = await import('pdf-parse');
      const parser = new PDFParse({ data: bytes });
      try { text = (await parser.getText()).text || ''; } finally { await parser.destroy(); }
    } else if (validated.extension === 'docx') {
      const mammoth = await import('mammoth');
      text = (await mammoth.extractRawText({ buffer: bytes })).value || '';
    }
    if (text.trim().length >= 40) {
      const { data: existing } = await db.from('resumes').select('id,resume_data')
        .eq('user_id', user.id).order('updated_at', { ascending: false }).limit(1).maybeSingle();
      const result = mergeResume(existing?.resume_data ?? null, parseResumeText(text));
      const payload = { user_id: user.id, resume_data: result.resume, updated_at: new Date().toISOString() };
      const write = existing
        ? db.from('resumes').update(payload).eq('id', existing.id).eq('user_id', user.id)
        : db.from('resumes').insert(payload);
      const { error: mergeError } = await write;
      if (!mergeError) merged = result.added;
    }
  } catch { merged = null; }
  return NextResponse.json({ resume: data, merged }, { status: 201 });
}
