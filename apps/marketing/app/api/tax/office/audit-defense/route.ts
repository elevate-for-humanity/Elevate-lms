// pre-auth-registry: exempt - officeAccess verifies identity/MFA; claim reads are scoped to the caller's offices and status writes require office ownership.
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { officeAccess, OfficeAccessError } from '@/lib/tax-software/server/office-access';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { isClaimStatus } from '@/lib/tax-software/audit-defense';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
const headers = { 'Cache-Control': 'private, no-store' };
function fail(e: unknown) {
  return NextResponse.json(
    { error: e instanceof OfficeAccessError ? e.code : 'CLAIMS_UNAVAILABLE' },
    { status: e instanceof OfficeAccessError ? e.status : 500, headers },
  );
}

/**
 * The office side of Audit Defense: notice claims filed by customers
 * land here, scoped to the offices the caller belongs to, and the
 * owning office works them (received → in review → responded → closed).
 * This is the delivery path behind the product's coverage promise.
 */
export async function GET() {
  try {
    const { db, officeIds } = await officeAccess();
    const { data, error } = await db
      .from('tax_audit_defense_claims')
      .select(
        'id,enrollment_id,tax_return_id,office_id,notice_type,notice_date,description,status,created_at,updated_at',
      )
      .in('office_id', officeIds)
      .order('created_at', { ascending: false })
      .limit(100);
    if (error) throw Error('CLAIMS_READ_FAILED');
    return NextResponse.json({ claims: data ?? [] }, { headers });
  } catch (e) {
    return fail(e);
  }
}

const bodySchema = z
  .object({
    action: z.literal('update_claim_status'),
    claimId: z.string().uuid(),
    status: z.string(),
  })
  .strict();

export async function POST(req: NextRequest) {
  const limited = await applyRateLimit(req, 'api');
  if (limited) return limited;
  try {
    const { db, officeIds, ownedIds } = await officeAccess();
    const parsed = bodySchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success || !isClaimStatus(parsed.data.status)) {
      return NextResponse.json({ error: 'INVALID_CLAIM_UPDATE' }, { status: 400, headers });
    }
    const { data: claim } = await db
      .from('tax_audit_defense_claims')
      .select('id,office_id')
      .eq('id', parsed.data.claimId)
      .maybeSingle();
    if (!claim || !claim.office_id || !officeIds.includes(claim.office_id)) {
      return NextResponse.json({ error: 'CLAIM_NOT_FOUND' }, { status: 404, headers });
    }
    if (!ownedIds.includes(claim.office_id)) {
      return NextResponse.json({ error: 'OFFICE_OWNER_REQUIRED' }, { status: 403, headers });
    }
    const { data, error } = await db
      .from('tax_audit_defense_claims')
      .update({ status: parsed.data.status, updated_at: new Date().toISOString() })
      .eq('id', claim.id)
      .select('id,status,updated_at')
      .single();
    if (error) throw Error('CLAIM_UPDATE_FAILED');
    return NextResponse.json({ claim: data }, { headers });
  } catch (e) {
    return fail(e);
  }
}
