import { NextRequest } from 'next/server';
import { taxJson } from '@/lib/tax-software/server/response';
import { createClient } from '@/lib/supabase/server';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { STANDARD_DEDUCTION_2026 } from '@/lib/tax-software/calculation/ty2026-base-1040';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export async function GET() {
  const s = await createClient();
  const verifiedSession2 = await getVerifiedUser(s);
  if (verifiedSession2.status === 'verification_unavailable') {
    return taxJson({ error: 'AUTH_PROVIDER_UNAVAILABLE', message: 'Authentication verification is temporarily unavailable. Retry shortly.' }, { status: 503, headers: { 'Retry-After': '30' } });
  }
  const user = verifiedSession2.user;
  if (!user) return taxJson({ error: 'Unauthorized' }, { status: 401 });
  const { data, error } = await s
    .from('tax_returns')
    .select('id,tax_year,filing_status,status')
    .eq('created_by_user_id', user.id)
    .eq('service_type', 'self_file')
    .order('updated_at', { ascending: false });
  if (error) return returnError(error, 'Unable to load returns');
  return taxJson({ returns: data ?? [], accountEmail: user.email ?? null });
}
export async function POST(req: NextRequest) {
  const limited = await applyRateLimit(req, 'api');
  if (limited) return limited;
  const s = await createClient();
  const verifiedSession = await getVerifiedUser(s);
  if (verifiedSession.status === 'verification_unavailable') {
    return taxJson({ error: 'AUTH_PROVIDER_UNAVAILABLE', message: 'Authentication verification is temporarily unavailable. Retry shortly.' }, { status: 503, headers: { 'Retry-After': '30' } });
  }
  const user = verifiedSession.user;
  if (!user) return taxJson({ error: 'Unauthorized' }, { status: 401 });
  const b = await req.json().catch(() => null);
  if (
    !b ||
    b.taxYear !== 2026 ||
    !Object.prototype.hasOwnProperty.call(STANDARD_DEDUCTION_2026, b.filingStatus)
  )
    return taxJson({ error: 'Select tax year 2026 and a valid filing status' }, { status: 400 });
  const { data, error } = await s
    .from('tax_returns')
    .insert({
      created_by_user_id: user.id,
      tax_year: b.taxYear,
      filing_status: b.filingStatus,
      service_type: 'self_file',
      status: 'in_progress',
      return_json: {},
    })
    .select('id')
    .single();
  if (error) return returnError(error, 'Unable to start return');
  return taxJson({ success: true, returnId: data.id }, { status: 201 });
}

function returnError(error: { code?: string; message: string }, fallback: string) {
  if (error.code === '42501' && error.message.includes('require_privileged_aal2')) {
    return taxJson(
      { error: 'Verify your account to access your tax return.', code: 'MFA_REQUIRED' },
      { status: 403 },
    );
  }
  console.error('[tax/returns] Database operation failed', { code: error.code });
  return taxJson({ error: fallback }, { status: 500 });
}
