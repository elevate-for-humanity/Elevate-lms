// pre-auth-registry: exempt — requireOwnedTaxReturn verifies the session and return ownership before any read or write.
import { NextRequest } from 'next/server';
import { taxJson } from '@/lib/tax-software/server/response';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import {
  recordTaxReturnEvent,
  requireOwnedTaxReturn,
} from '@/lib/tax-software/server/return-access';
import {
  AUDIT_DEFENSE_COVERAGE,
  AUDIT_DEFENSE_EXCLUSIONS,
  AUDIT_DEFENSE_PRODUCT,
  initialEnrollmentStatus,
  validateAuditDefenseClaim,
} from '@/lib/tax-software/audit-defense';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * Audit Defense product surface for one return: the product definition
 * (price is the owner's ruling — null until she sets it), the return's
 * enrollment, and its notice claims. Enrollment today records a
 * reservation (`reserved_unpriced`); it never charges anything.
 */
export async function GET(req: NextRequest) {
  const ctx = await requireOwnedTaxReturn(req.nextUrl.searchParams.get('returnId'));
  if ('error' in ctx) return ctx.error;
  const { supabase, user, taxReturn } = ctx;
  const [enrollment, claims] = await Promise.all([
    supabase
      .from('tax_audit_defense_enrollments')
      .select('id,status,price_cents,tax_year,enrolled_at')
      .eq('tax_return_id', taxReturn.id)
      .eq('user_id', user.id)
      .maybeSingle(),
    supabase
      .from('tax_audit_defense_claims')
      .select('id,notice_type,notice_date,description,status,created_at')
      .eq('tax_return_id', taxReturn.id)
      .eq('user_id', user.id)
      .order('created_at', { ascending: false }),
  ]);
  if (enrollment.error || claims.error) {
    return taxJson({ error: 'Unable to load Audit Defense' }, { status: 500 });
  }
  return taxJson({
    product: {
      code: AUDIT_DEFENSE_PRODUCT.code,
      name: AUDIT_DEFENSE_PRODUCT.name,
      priceCents: AUDIT_DEFENSE_PRODUCT.priceCents,
      salesActive: AUDIT_DEFENSE_PRODUCT.salesActive,
      coverage: AUDIT_DEFENSE_COVERAGE,
      exclusions: AUDIT_DEFENSE_EXCLUSIONS,
    },
    enrollment: enrollment.data,
    claims: claims.data ?? [],
  });
}

export async function POST(req: NextRequest) {
  const limited = await applyRateLimit(req, 'api');
  if (limited) return limited;
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return taxJson({ error: 'Invalid request' }, { status: 400 });
  const ctx = await requireOwnedTaxReturn(body.returnId);
  if ('error' in ctx) return ctx.error;
  const { supabase, user, taxReturn } = ctx;

  const { data: returnOffice } = await supabase
    .from('tax_returns')
    .select('office_id')
    .eq('id', taxReturn.id)
    .maybeSingle();

  if (body.action === 'enroll') {
    const status = initialEnrollmentStatus();
    const { data, error } = await supabase
      .from('tax_audit_defense_enrollments')
      .upsert(
        {
          tax_return_id: taxReturn.id,
          user_id: user.id,
          office_id: returnOffice?.office_id ?? null,
          tax_year: taxReturn.tax_year,
          status,
          price_cents: AUDIT_DEFENSE_PRODUCT.priceCents,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'tax_return_id' },
      )
      .select('id,status,price_cents,tax_year,enrolled_at')
      .single();
    if (error) return taxJson({ error: 'Unable to record enrollment' }, { status: 500 });
    await recordTaxReturnEvent(supabase, {
      returnId: taxReturn.id,
      userId: user.id,
      eventType: 'audit_defense_enrolled',
      detail: { enrollmentId: data.id, status: data.status },
    });
    return taxJson({ enrollment: data });
  }

  if (body.action === 'file_claim') {
    const { data: enrollment } = await supabase
      .from('tax_audit_defense_enrollments')
      .select('id,status')
      .eq('tax_return_id', taxReturn.id)
      .eq('user_id', user.id)
      .maybeSingle();
    if (!enrollment) {
      return taxJson(
        { error: 'Enroll this return in Audit Defense before filing a notice claim.' },
        { status: 409 },
      );
    }
    const claim = validateAuditDefenseClaim({
      noticeType: body.noticeType,
      noticeDate: body.noticeDate,
      description: body.description,
    });
    if ('error' in claim) return taxJson({ error: claim.error }, { status: 400 });
    const { data, error } = await supabase
      .from('tax_audit_defense_claims')
      .insert({
        enrollment_id: enrollment.id,
        tax_return_id: taxReturn.id,
        user_id: user.id,
        office_id: returnOffice?.office_id ?? null,
        notice_type: claim.noticeType,
        notice_date: claim.noticeDate,
        description: claim.description,
      })
      .select('id,notice_type,notice_date,description,status,created_at')
      .single();
    if (error) return taxJson({ error: 'Unable to file the claim' }, { status: 500 });
    await recordTaxReturnEvent(supabase, {
      returnId: taxReturn.id,
      userId: user.id,
      eventType: 'audit_defense_claim_filed',
      detail: { claimId: data.id, noticeType: data.notice_type },
    });
    return taxJson({ claim: data });
  }

  return taxJson({ error: 'Unknown action' }, { status: 400 });
}
