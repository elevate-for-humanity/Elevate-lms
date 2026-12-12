/**
 * POST/GET /api/compliance/record
 *
 * Server endpoint for the compliance recording client
 * (lib/compliance/enforcement.ts), used by the learner onboarding
 * agreement and handbook pages.
 *
 * This route did not exist: every client call 404'd, the client helper
 * swallowed the failure, and students saw only the generic
 * "Failed to record agreement" message — for every student, every time.
 * Recording now delegates to the canonical recorder
 * (lib/legal/recordAgreementAcceptance), which is idempotent on retry,
 * and failures return the recorder's specific error instead of a
 * swallowed generic one.
 */

import { NextRequest, NextResponse } from 'next/server';
import { logger } from '@/lib/logger';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import {
  recordAgreementAcceptance,
  extractRequestMetadata,
  type AgreementType,
  type SignatureMethod,
} from '@/lib/legal/recordAgreementAcceptance';
import { getVerifiedUser } from '@/lib/auth/resolve-session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const AGREEMENT_TYPES: ReadonlySet<string> = new Set<AgreementType>([
  'enrollment',
  'handbook',
  'data_sharing',
  'program_holder_mou',
  'employer_agreement',
  'staff_agreement',
  'ferpa',
  'participation',
  'media_release',
  'eula',
  'tos',
  'aup',
  'disclosures',
  'license',
  'nda',
  'mou',
  'apprenticeship_agreement',
  'instructor_curriculum_ip',
]);

const SIGNATURE_METHODS: ReadonlySet<string> = new Set<SignatureMethod>([
  'checkbox',
  'typed',
  'drawn',
]);

async function authenticate() {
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
  return user;
}

export async function GET(req: NextRequest) {
  const user = await authenticate();
  if (user instanceof NextResponse) return user;
  if (!user) {
    return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  }
  const adminDb = await requireAdminClient();
  if (!adminDb) {
    return NextResponse.json({ error: 'Database unavailable' }, { status: 503 });
  }

  const type = req.nextUrl.searchParams.get('type');
  let query = adminDb
    .from('license_agreement_acceptances')
    .select('id, agreement_type, document_version, accepted_at, signer_name, signature_method')
    .eq('user_id', user.id)
    .order('accepted_at', { ascending: false });
  if (type === 'agreements' || type === 'handbook') {
    // 'agreements' returns every acceptance; 'handbook' only handbook rows.
    if (type === 'handbook') query = query.eq('agreement_type', 'handbook');
    const { data, error } = await query;
    if (error) {
      logger.error('Compliance record lookup failed', new Error(error.message));
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
    return NextResponse.json({ success: true, data: data ?? [] });
  }

  const { data, error } = await query;
  if (error) {
    logger.error('Compliance record lookup failed', new Error(error.message));
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  const rows = data ?? [];
  return NextResponse.json({
    success: true,
    data: rows,
    agreements: rows,
    handbook: rows.filter((row: any) => row.agreement_type === 'handbook'),
  });
}

export async function POST(req: NextRequest) {
  const user = await authenticate();
  if (user instanceof NextResponse) return user;
  if (!user?.email) {
    return NextResponse.json(
      { success: false, error: 'Not authenticated' },
      { status: 401 },
    );
  }
  const adminDb = await requireAdminClient();
  if (!adminDb) {
    return NextResponse.json(
      { success: false, error: 'Database unavailable' },
      { status: 503 },
    );
  }

  let body: Record<string, any> = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      { success: false, error: 'Request body must be valid JSON' },
      { status: 400 },
    );
  }

  const { data: profile } = await adminDb
    .from('profiles')
    .select('role, full_name')
    .eq('id', user.id)
    .maybeSingle();
  const userRole = profile?.role || 'student';
  const { ipAddress, userAgent } = extractRequestMetadata(req.headers);

  if (body.action === 'agreement_acceptance') {
    const agreementType = String(body.agreementType || '');
    if (!AGREEMENT_TYPES.has(agreementType)) {
      return NextResponse.json(
        { success: false, error: `Unsupported agreement type: ${agreementType || '(missing)'}` },
        { status: 400 },
      );
    }
    const documentVersion = String(body.documentVersion || '').trim();
    const signerName = String(body.signerName || '').trim();
    const signerEmail = String(body.signerEmail || '').trim();
    if (!documentVersion || !signerName || !signerEmail) {
      return NextResponse.json(
        {
          success: false,
          error: 'documentVersion, signerName and signerEmail are required to record an agreement',
        },
        { status: 400 },
      );
    }
    const signatureMethod = SIGNATURE_METHODS.has(body.signatureMethod)
      ? (body.signatureMethod as SignatureMethod)
      : 'checkbox';

    const result = await recordAgreementAcceptance({
      supabase: adminDb,
      userId: user.id,
      userEmail: user.email,
      userRole,
      agreementType: agreementType as AgreementType,
      documentVersion,
      signerName,
      signerEmail,
      signatureMethod,
      signatureTyped: body.signatureTyped,
      signatureData: body.signatureData,
      ipAddress,
      userAgent,
      context: body.acceptanceContext || 'onboarding',
      organizationId: body.organizationId || undefined,
      tenantId: body.tenantId || undefined,
      programId: body.programId || undefined,
    });
    if (!result.success) {
      logger.error('Agreement acceptance recording failed', undefined, {
        userId: user.id,
        agreementType,
        error: result.error,
      });
      return NextResponse.json(
        { success: false, error: result.error || 'Failed to record agreement' },
        { status: 400 },
      );
    }
    return NextResponse.json({
      success: true,
      acceptanceId: result.id,
      alreadyExists: result.alreadyExists ?? false,
    });
  }

  if (body.action === 'handbook_acknowledgment') {
    const result = await recordAgreementAcceptance({
      supabase: adminDb,
      userId: user.id,
      userEmail: user.email,
      userRole,
      agreementType: 'handbook',
      documentVersion: String(body.handbookVersion || '1.0'),
      signerName: profile?.full_name || user.email.split('@')[0],
      signerEmail: user.email,
      signatureMethod: 'checkbox',
      ipAddress,
      userAgent,
      context: 'handbook_acknowledgment',
    });
    if (!result.success) {
      logger.error('Handbook acknowledgment recording failed', undefined, {
        userId: user.id,
        error: result.error,
      });
      return NextResponse.json(
        { success: false, error: result.error || 'Failed to record acknowledgment' },
        { status: 400 },
      );
    }
    return NextResponse.json({
      success: true,
      acceptanceId: result.id,
      alreadyExists: result.alreadyExists ?? false,
    });
  }

  return NextResponse.json(
    { success: false, error: `Unsupported action: ${String(body.action || '(missing)')}` },
    { status: 400 },
  );
}
