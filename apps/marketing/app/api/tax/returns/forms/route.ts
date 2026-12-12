import { taxJson } from '@/lib/tax-software/server/response';
import { NextRequest } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { federalInputSchema } from '@/lib/tax-software/calculation/input-schema';
import { withTrackerState } from '@/lib/tax-software/workspace';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
export const dynamic = 'force-dynamic';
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
  const body = await req.json().catch(() => null),
    parsed = federalInputSchema.safeParse(body?.inputs);
  if (typeof body?.returnId !== 'string' || !parsed.success)
    return taxJson({ error: 'Check the income, deduction and payment fields.' }, { status: 400 });
  const { data: r, error } = await s
    .from('tax_returns')
    .select('id,return_json,updated_at')
    .eq('id', body.returnId)
    .eq('created_by_user_id', user.id)
    .eq('service_type', 'self_file')
    .maybeSingle();
  if (error) return taxJson({ error: 'Unable to load return' }, { status: 500 });
  if (!r) return taxJson({ error: 'Return not found' }, { status: 404 });
  // Editing federal inputs invalidates the calculation and any signature
  // authorization bound to it: tracker returns to in_progress.
  const json = withTrackerState(
    { ...r.return_json, federalInputs: parsed.data, privateProfileComplete: false },
    'in_progress',
    'system',
  );
  delete json.calculation;
  const { data: saved, error: writeError } = await s
    .from('tax_returns')
    .update({ return_json: json, updated_at: new Date().toISOString() })
    .eq('id', r.id)
    .eq('created_by_user_id', user.id)
    .eq('service_type', 'self_file')
    .eq('updated_at', r.updated_at)
    .select('id')
    .maybeSingle();
  if (writeError) return taxJson({ error: 'Unable to save federal forms' }, { status: 500 });
  if (!saved)
    return taxJson({ error: 'The return changed. Reload before saving.' }, { status: 409 });
  return taxJson(
    { success: true, inputs: parsed.data },
    { headers: { 'Cache-Control': 'private, no-store' } },
  );
}
