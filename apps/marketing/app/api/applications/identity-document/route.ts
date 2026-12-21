// pre-auth-registry: exempt - identity documents are intentionally staged before account creation and reconciled to the matching application by normalized email/program metadata, exactly like transfer-hours evidence.
import { NextResponse } from 'next/server';
import { createHash, randomUUID } from 'node:crypto';
import { getAdminClient } from '@/lib/supabase/admin';
import { logger } from '@/lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/**
 * Staged identity-document upload for the application surfaces (owner rule,
 * Dec 7 2026): the application collects the ID front, ID back, and selfie.
 * Applicants have no account yet, so the file is staged in private storage
 * with a documents row (photo_id, verified=false, pending) keyed by
 * normalized email + program; capture at submission links it to the user and
 * approval auto-approves the completed packet. Identity NEVER enters a
 * manual review queue — no review_queue item is created here.
 */

const MAX_FILE_BYTES = 10 * 1024 * 1024;
const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const IDENTITY_PARTS = new Set(['front', 'back', 'selfie']);

function safeFileName(name: string) {
  const cleaned = name
    .normalize('NFKD')
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
    .slice(0, 120);
  return cleaned || 'identity-document';
}

function cleanText(value: FormDataEntryValue | null, max = 100): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

async function findExistingApplication(
  db: NonNullable<Awaited<ReturnType<typeof getAdminClient>>>,
  normalizedEmail: string,
  program: string,
) {
  const normalized = await db
    .from('applications')
    .select('id')
    .eq('program_interest', program)
    .eq('normalized_email', normalizedEmail)
    .not('status', 'in', '("rejected","withdrawn","duplicate")')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (!normalized.error && normalized.data?.id) return normalized.data;

  const fallback = await db
    .from('applications')
    .select('id')
    .eq('program_interest', program)
    .ilike('email', normalizedEmail)
    .not('status', 'in', '("rejected","withdrawn","duplicate")')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  return fallback.error ? null : fallback.data;
}

export async function POST(req: Request) {
  // Deliberately NO rate limit: these uploads are part of the application
  // flow, and the shared 'contact' bucket they used to draw from locked
  // real applicants out of their final submission (Dec 14 2026). See the
  // note in apps/marketing/app/api/applications/route.ts.
  try {
    const form = await req.formData();
    const file = form.get('file');
    const normalizedEmail = cleanText(form.get('email'), 200).toLowerCase();
    const program = cleanText(form.get('program'), 200).toLowerCase();
    const identityPart = cleanText(form.get('identityPart'), 20).toLowerCase();
    const idType = cleanText(form.get('idType'), 50);
    const idState = cleanText(form.get('idState'), 30);
    const idExpiration = cleanText(form.get('idExpiration'), 20);

    if (!(file instanceof File)) {
      return NextResponse.json({ error: 'An identity document image is required.' }, { status: 400 });
    }
    if (!normalizedEmail || !normalizedEmail.includes('@')) {
      return NextResponse.json({ error: 'A valid applicant email is required.' }, { status: 400 });
    }
    if (!program) {
      return NextResponse.json({ error: 'A program is required.' }, { status: 400 });
    }
    if (!IDENTITY_PARTS.has(identityPart)) {
      return NextResponse.json({ error: 'Identity part must be front, back, or selfie.' }, { status: 400 });
    }
    if (file.size <= 0 || file.size > MAX_FILE_BYTES) {
      return NextResponse.json({ error: 'Identity images must be 10 MB or smaller.' }, { status: 400 });
    }
    if (!ALLOWED_MIME_TYPES.has(file.type)) {
      return NextResponse.json({ error: 'Upload a JPG, PNG, or WEBP image.' }, { status: 400 });
    }

    const db = await getAdminClient();
    if (!db) {
      return NextResponse.json({ error: 'Document upload service is temporarily unavailable.' }, { status: 503 });
    }

    const existingApplication = await findExistingApplication(db, normalizedEmail, program);
    const applicationId = existingApplication?.id ?? null;
    const emailKey = createHash('sha256').update(`${normalizedEmail}|${program}`).digest('hex').slice(0, 24);
    const folder = applicationId ? `applications/${applicationId}` : `pending-applications/${emailKey}`;
    const path = `${folder}/identity/${identityPart}-${Date.now()}-${randomUUID()}-${safeFileName(file.name)}`;
    const bytes = Buffer.from(await file.arrayBuffer());

    const { error: storageError } = await db.storage.from('documents').upload(path, bytes, {
      contentType: file.type,
      cacheControl: '3600',
      upsert: false,
    });

    if (storageError) {
      logger.error('[identity-document] storage upload failed', {
        program,
        identityPart,
        error: storageError.message,
      });
      return NextResponse.json({ error: 'Identity document could not be uploaded.' }, { status: 500 });
    }

    const { data: document, error: documentError } = await db
      .from('documents')
      .insert({
        user_id: null,
        uploaded_by: null,
        application_id: applicationId,
        document_type: 'photo_id',
        file_name:
          identityPart === 'front'
            ? 'government-id-front'
            : identityPart === 'back'
              ? 'government-id-back'
              : 'identity-selfie',
        file_size: file.size,
        file_size_bytes: file.size,
        file_url: null,
        file_path: path,
        mime_type: file.type,
        // Created unverified at upload. The packet is approved automatically
        // at application approval when it verifies complete — never by a
        // person in a review queue.
        status: 'pending_review',
        verification_status: 'pending',
        verified: false,
        owner_type: null,
        owner_id: null,
        metadata: {
          identity_part: identityPart,
          id_type: idType || null,
          issuing_state: idState || null,
          expiration_date: idExpiration || null,
          normalized_email: normalizedEmail,
          program_slug: program,
          staged: !applicationId,
        },
      })
      .select('id')
      .single();

    if (documentError || !document?.id) {
      await db.storage.from('documents').remove([path]);
      logger.error('[identity-document] document row insert failed', {
        program,
        identityPart,
        error: documentError?.message,
      });
      return NextResponse.json({ error: 'Identity document could not be recorded.' }, { status: 500 });
    }

    return NextResponse.json({
      ok: true,
      documentId: document.id,
      linkedApplicationId: applicationId,
    });
  } catch (error) {
    logger.error('[identity-document] unexpected failure', {
      error: error instanceof Error ? error.message : String(error),
    });
    return NextResponse.json({ error: 'Identity document could not be uploaded.' }, { status: 500 });
  }
}
