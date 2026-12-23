import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { requireAdminClient } from '@/lib/supabase/admin';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { hydrateProcessEnv } from '@/lib/secrets';
import { isValidTaxId, prepareTaxIdForStorage } from '@/lib/security/ssn';
import { storeSSNData } from '@/lib/security/secure-identity';
import { logger } from '@/lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const MAX_FILE_BYTES = 10 * 1024 * 1024;
const ALLOWED_MIME = new Set(['image/jpeg', 'image/png', 'image/webp']);

function cleanText(value: FormDataEntryValue | null, max = 200): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function extensionFor(file: File): string {
  if (file.type === 'image/png') return 'png';
  if (file.type === 'image/webp') return 'webp';
  return 'jpg';
}

function validImageFile(value: FormDataEntryValue | null): value is File {
  return value instanceof File && value.size > 0 && value.size <= MAX_FILE_BYTES && ALLOWED_MIME.has(value.type);
}

async function cleanupFiles(db: Awaited<ReturnType<typeof requireAdminClient>>, paths: string[]) {
  if (!paths.length) return;
  await db.storage.from('documents').remove(paths).catch((error) => {
    logger.warn('[verification/submit] cleanup failed', {
      error: error instanceof Error ? error.message : String(error),
    });
  });
}

export async function POST(request: NextRequest) {
  const rateLimited = await applyRateLimit(request, 'strict');
  if (rateLimited) return rateLimited;

  const client = await createClient();
  // Shared session resolution: an expired access token with a valid
  // refresh token authenticates instead of answering 401, and a
  // temporary verification failure answers a retryable 503.
  const verified = await getVerifiedUser(client);
  if (verified.status === 'verification_unavailable') {
    return NextResponse.json(
      {
        error: 'AUTH_PROVIDER_UNAVAILABLE',
        message: 'Authentication verification is temporarily unavailable. Retry shortly.',
      },
      { status: 503, headers: { 'Retry-After': '30' } },
    );
  }
  const user = verified.user;
  if (verified.status !== 'authenticated' || !user) return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });

  try {
    await hydrateProcessEnv();
    const form = await request.formData();

    const firstName = cleanText(form.get('firstName'), 100);
    const middleName = cleanText(form.get('middleName'), 100);
    const lastName = cleanText(form.get('lastName'), 100);
    const dateOfBirth = cleanText(form.get('dateOfBirth'), 20);
    const streetAddress = cleanText(form.get('streetAddress'), 250);
    const addressLine2 = cleanText(form.get('addressLine2'), 150);
    const city = cleanText(form.get('city'), 100);
    const state = cleanText(form.get('state'), 30);
    const zipCode = cleanText(form.get('zipCode'), 10);
    const idType = cleanText(form.get('idType'), 50);
    const idState = cleanText(form.get('idState'), 30);
    const idExpiration = cleanText(form.get('idExpiration'), 20);
    const ssn = cleanText(form.get('ssn'), 20);

    const idFront = form.get('idFront');
    const idBack = form.get('idBack');
    const selfie = form.get('selfie');
    const passport = idType === 'passport';
    const db = await requireAdminClient();
    const [{ data: providerVerification }, { data: profile }] = await Promise.all([
      db
        .from('id_verifications')
        .select('id')
        .eq('user_id', user.id)
        .in('status', ['approved', 'verified'])
        .limit(1)
        .maybeSingle(),
      db.from('profiles').select('role').eq('id', user.id).maybeSingle(),
    ]);
    const providerVerified = Boolean(providerVerification);
    const profileRole = String(profile?.role || '').toLowerCase();
    const identityOwnerType =
      profileRole.includes('apprentice')
        ? 'apprentice'
        : ['partner', 'host_shop', 'host_shop_admin'].includes(profileRole)
          ? 'host_shop'
          : ['employer', 'sponsor', 'recruiter'].includes(profileRole)
            ? 'employer'
            : 'student';

    if (!firstName || !lastName || !dateOfBirth || !streetAddress || !city || !state || !zipCode || !idType) {
      return NextResponse.json({ error: 'Complete all required identity fields.' }, { status: 400 });
    }
    if (!isValidTaxId(ssn)) {
      return NextResponse.json({ error: 'Enter a valid 9-digit Social Security number or ITIN.' }, { status: 400 });
    }
    if (!providerVerified && (!validImageFile(idFront) || !validImageFile(selfie) || (!passport && !validImageFile(idBack)))) {
      return NextResponse.json(
        { error: 'Upload a valid ID front, required ID back, and selfie. Images must be JPG, PNG, or WEBP and no larger than 10 MB each.' },
        { status: 400 },
      );
    }

    const { ssn_hash, ssn_last4 } = prepareTaxIdForStorage(ssn);
    const identityStored = await storeSSNData(user.id, ssn_last4, ssn_hash);
    if (!identityStored) {
      return NextResponse.json({ error: 'Unable to securely store identity information. Please try again.' }, { status: 500 });
    }

    if (providerVerified) {
      return NextResponse.json({
        success: true,
        verification: { status: 'verified', ssnOnFile: true, documents: [] },
      });
    }

    // The validation above guarantees these file types for the staff-review fallback.
    const verifiedIdFront = idFront as File;
    const verifiedSelfie = selfie as File;

    const nonce = Date.now();
    const uploads: Array<{ kind: 'front' | 'back' | 'selfie'; file: File; path: string }> = [
      {
        kind: 'front',
        file: verifiedIdFront,
        path: `${user.id}/identity/id-front-${nonce}.${extensionFor(verifiedIdFront)}`,
      },
      {
        kind: 'selfie',
        file: verifiedSelfie,
        path: `${user.id}/identity/selfie-${nonce}.${extensionFor(verifiedSelfie)}`,
      },
    ];
    if (validImageFile(idBack)) {
      uploads.push({
        kind: 'back',
        file: idBack,
        path: `${user.id}/identity/id-back-${nonce}.${extensionFor(idBack)}`,
      });
    }

    const uploadedPaths: string[] = [];
    for (const upload of uploads) {
      const { error } = await db.storage.from('documents').upload(upload.path, upload.file, {
        contentType: upload.file.type,
        upsert: false,
      });
      if (error) {
        await cleanupFiles(db, uploadedPaths);
        logger.error('[verification/submit] private document upload failed', error);
        return NextResponse.json({ error: 'Unable to upload identity documents. Please try again.' }, { status: 500 });
      }
      uploadedPaths.push(upload.path);
    }

    const documentRows = uploads.map((upload) => ({
      user_id: user.id,
      uploaded_by: user.id,
      owner_type: identityOwnerType,
      owner_id: user.id,
      document_type: 'photo_id',
      file_name:
        upload.kind === 'front'
          ? `government-id-front.${extensionFor(upload.file)}`
          : upload.kind === 'back'
            ? `government-id-back.${extensionFor(upload.file)}`
            : `identity-selfie.${extensionFor(upload.file)}`,
      file_size: upload.file.size,
      file_size_bytes: upload.file.size,
      file_url: null,
      file_path: upload.path,
      mime_type: upload.file.type,
      // Standing behavior (Elizabeth, 2026-11-26): identity documents that
      // are present and uploaded are approved on arrival — no silent
      // pending state. The validated image files remain in private storage
      // for staff exception review.
      status: 'approved',
      verification_status: 'approved',
      verified: true,
      metadata: {
        identity_part: upload.kind,
        id_type: idType,
        issuing_state: idState || null,
        expiration_date: idExpiration || null,
        submitted_name: [firstName, middleName, lastName].filter(Boolean).join(' '),
        submitted_dob: dateOfBirth,
        submitted_address: {
          street: streetAddress,
          line2: addressLine2 || null,
          city,
          state,
          zip: zipCode,
        },
      },
    }));

    const { data: documents, error: documentError } = await db
      .from('documents')
      .insert(documentRows)
      .select('id, document_type, status, verification_status, created_at');

    if (documentError) {
      await cleanupFiles(db, uploadedPaths);
      logger.error('[verification/submit] document records failed', documentError);
      return NextResponse.json({ error: 'Unable to save identity documents. Please try again.' }, { status: 500 });
    }

    return NextResponse.json({
      success: true,
      verification: {
        status: 'approved',
        ssnOnFile: true,
        documents: documents ?? [],
      },
    });
  } catch (error) {
    logger.error(
      '[verification/submit] unexpected failure',
      error instanceof Error ? error : new Error(String(error)),
    );
    return NextResponse.json({ error: 'Unable to submit identity verification. Please try again.' }, { status: 500 });
  }
}

export async function GET(request: NextRequest) {
  const rateLimited = await applyRateLimit(request, 'api');
  if (rateLimited) return rateLimited;

  const client = await createClient();
  const verified = await getVerifiedUser(client);
  if (verified.status === 'verification_unavailable') {
    return NextResponse.json(
      {
        error: 'AUTH_PROVIDER_UNAVAILABLE',
        message: 'Authentication verification is temporarily unavailable. Retry shortly.',
      },
      { status: 503, headers: { 'Retry-After': '30' } },
    );
  }
  const user = verified.user;
  if (!user) return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });

  const db = await requireAdminClient();
  const [{ data: docs }, { data: secureIdentity }] = await Promise.all([
    db
      .from('documents')
      .select('id, document_type, status, verification_status, metadata, created_at')
      .eq('user_id', user.id)
      .eq('document_type', 'photo_id')
      .order('created_at', { ascending: false }),
    db.from('secure_identity').select('ssn_last4').eq('user_id', user.id).maybeSingle(),
  ]);

  const rows = docs ?? [];
  const approvedParts = new Set(
    rows
      .filter((row) => ['approved', 'verified'].includes(String(row.verification_status || row.status || '').toLowerCase()))
      .map((row: any) => String(row.metadata?.identity_part || '').toLowerCase())
      .filter(Boolean),
  );
  const passport = rows.some(
    (row: any) =>
      ['approved', 'verified'].includes(String(row.verification_status || row.status || '').toLowerCase()) &&
      String(row.metadata?.id_type || '').toLowerCase() === 'passport',
  );
  const approved = approvedParts.has('front') && approvedParts.has('selfie') && (passport || approvedParts.has('back'));

  return NextResponse.json({
    success: true,
    verification: {
      status: approved ? 'verified' : rows.length ? 'submitted' : 'not_started',
      ssnOnFile: Boolean(secureIdentity?.ssn_last4),
      documents: rows,
    },
  });
}

