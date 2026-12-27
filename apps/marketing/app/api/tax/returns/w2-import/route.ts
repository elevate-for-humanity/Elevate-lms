// pre-auth-registry: exempt — requireOwnedTaxReturn verifies the session and return ownership before any read or write.
import { NextRequest } from 'next/server';
import { taxJson } from '@/lib/tax-software/server/response';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import {
  recordTaxReturnEvent,
  requireOwnedTaxReturn,
} from '@/lib/tax-software/server/return-access';
import {
  W2_PAYROLL_PROVIDERS,
  startPayrollImport,
} from '@/lib/tax-software/payroll-import';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * Payroll W-2 import attempts for one return. Starting an import with
 * the portal-document path issues the guided steps and tracks the
 * attempt until the existing W-2 confirm door closes it. Starting one
 * with a partner network records the attempt as not connected and
 * returns the exact partner gate — no connection is ever faked, and no
 * payroll credential is ever requested or stored.
 */
export async function GET(req: NextRequest) {
  const ctx = await requireOwnedTaxReturn(req.nextUrl.searchParams.get('returnId'));
  if ('error' in ctx) return ctx.error;
  const { supabase, user, taxReturn } = ctx;
  const { data, error } = await supabase
    .from('tax_w2_imports')
    .select('id,provider_id,status,employer_name,created_at,updated_at')
    .eq('tax_return_id', taxReturn.id)
    .eq('user_id', user.id)
    .order('created_at', { ascending: false });
  if (error) return taxJson({ error: 'Unable to load W-2 imports' }, { status: 500 });
  return taxJson({
    providers: W2_PAYROLL_PROVIDERS.map((p) => ({
      id: p.id,
      label: p.label,
      kind: p.kind,
      partnerGate: p.partnerGate,
      portalUrl: p.portalUrl,
    })),
    imports: data ?? [],
  });
}

export async function POST(req: NextRequest) {
  const limited = await applyRateLimit(req, 'api');
  if (limited) return limited;
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return taxJson({ error: 'Invalid request' }, { status: 400 });
  if (body.action !== 'start_import') {
    return taxJson({ error: 'Unknown action' }, { status: 400 });
  }
  const ctx = await requireOwnedTaxReturn(body.returnId);
  if ('error' in ctx) return ctx.error;
  const { supabase, user, taxReturn } = ctx;
  const started = startPayrollImport(body.providerId);
  if ('error' in started) return taxJson({ error: started.error }, { status: 400 });
  const employerName =
    typeof body.employerName === 'string' ? body.employerName.trim().slice(0, 200) || null : null;
  const { data, error } = await supabase
    .from('tax_w2_imports')
    .insert({
      tax_return_id: taxReturn.id,
      user_id: user.id,
      provider_id: started.provider.id,
      status: started.status,
      employer_name: employerName,
      detail:
        started.status === 'provider_not_connected'
          ? { gate: started.gate }
          : { stepsIssued: true },
    })
    .select('id,provider_id,status,employer_name,created_at')
    .single();
  if (error) return taxJson({ error: 'Unable to start the import' }, { status: 500 });
  await recordTaxReturnEvent(supabase, {
    returnId: taxReturn.id,
    userId: user.id,
    eventType: 'w2_payroll_import_started',
    detail: { importId: data.id, providerId: started.provider.id, status: started.status },
  });
  return taxJson({
    import: data,
    ...(started.status === 'guided_steps_issued'
      ? { steps: started.steps }
      : { gate: started.gate }),
  });
}
