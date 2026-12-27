import { NextRequest } from 'next/server';
import { taxJson } from '@/lib/tax-software/server/response';
import { createClient } from '@/lib/supabase/server';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const money = (v: unknown) => {
  if (v === null || v === undefined || (typeof v === 'string' && !v.trim())) return null;
  if (typeof v !== 'number' && typeof v !== 'string') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
export async function POST(req: NextRequest) {
  const limited = await applyRateLimit(req, 'api');
  if (limited) return limited;
  const supabase = await createClient();
  const verifiedSession = await getVerifiedUser(supabase);
  if (verifiedSession.status === 'verification_unavailable') {
    return taxJson({ error: 'AUTH_PROVIDER_UNAVAILABLE', message: 'Authentication verification is temporarily unavailable. Retry shortly.' }, { status: 503, headers: { 'Retry-After': '30' } });
  }
  const user = verifiedSession.user;
  if (!user) return taxJson({ error: 'Unauthorized' }, { status: 401 });
  const body = await req.json().catch(() => null);
  if (!body) return taxJson({ error: 'Invalid request' }, { status: 400 });
  const returnId = String(body.returnId || '');
  if (!returnId) return taxJson({ error: 'returnId is required' }, { status: 400 });
  const { data: taxReturn, error: returnError } = await supabase
    .from('tax_returns')
    .select('id,created_by_user_id,filing_status')
    .eq('id', returnId)
    .eq('created_by_user_id', user.id)
    .eq('service_type', 'self_file')
    .maybeSingle();
  if (returnError || !taxReturn) return taxJson({ error: 'Return not found' }, { status: 404 });
  const required = ['employerEin', 'employerName', 'wages'];
  for (const k of required)
    if (!String(body[k] ?? '').trim())
      return taxJson({ error: `${k} is required` }, { status: 400 });
  if (!/^\d{2}-?\d{7}$/.test(String(body.employerEin)))
    return taxJson({ error: 'Enter a valid employer EIN' }, { status: 400 });
  for (const k of [
    'wages',
    'federalWithholding',
    'socialSecurityWages',
    'socialSecurityTax',
    'medicareWages',
    'medicareTax',
    'stateWages',
    'stateWithholding',
  ]) {
    if (
      body[k] !== undefined &&
      body[k] !== null &&
      String(body[k]).trim() !== '' &&
      (money(body[k]) === null || Number(body[k]) < 0)
    )
      return taxJson({ error: `${k} must be a nonnegative amount` }, { status: 400 });
  }
  const owner = body.incomeOwner === 'spouse' ? 'spouse' : 'primary';
  if (owner === 'spouse' && taxReturn.filing_status !== 'married_joint')
    return taxJson({ error: 'Spouse wage statements require a joint return.' }, { status: 400 });
  const row = {
    income_owner: owner,
    tax_return_id: returnId,
    employer_ein: String(body.employerEin).trim(),
    employer_name: String(body.employerName).trim(),
    employer_address_street: String(body.employerStreet || '').trim() || null,
    employer_address_city: String(body.employerCity || '').trim() || null,
    employer_address_state:
      String(body.employerState || '')
        .trim()
        .toUpperCase() || null,
    employer_address_zip: String(body.employerZip || '').trim() || null,
    wages: money(body.wages),
    federal_withholding: money(body.federalWithholding) ?? 0,
    social_security_wages: money(body.socialSecurityWages),
    social_security_tax: money(body.socialSecurityTax),
    medicare_wages: money(body.medicareWages),
    medicare_tax: money(body.medicareTax),
    state_code: String(body.stateCode || '').trim() || null,
    state_wages: money(body.stateWages),
    state_withholding: money(body.stateWithholding),
  };
  const { data, error } = await supabase.from('tax_w2_income').insert(row).select('id').single();
  if (error) return taxJson({ error: 'Unable to save confirmed W-2' }, { status: 500 });
  // Close any open payroll-import attempt for this return: the confirmed
  // W-2 is the import's completion, whichever door the figures came by.
  // Best-effort in the fullest sense — any failure here (including the
  // imports table not existing yet) must never fail the confirm itself.
  try {
    await supabase
      .from('tax_w2_imports')
      .update({ status: 'confirmed', updated_at: new Date().toISOString() })
      .eq('tax_return_id', returnId)
      .eq('user_id', user.id)
      .in('status', ['guided_steps_issued', 'awaiting_document'])
      .then(
        () => {},
        () => {},
      );
  } catch {
    /* import close-out is bookkeeping; the confirmed W-2 already saved */
  }
  await supabase
    .from('tax_return_events')
    .insert({
      return_id: returnId,
      event_type: 'w2_confirmed',
      event_data: { w2_id: data.id },
      actor_user_id: user.id,
    })
    .then(
      () => {},
      () => {},
    );
  return taxJson({ success: true, w2Id: data.id });
}
