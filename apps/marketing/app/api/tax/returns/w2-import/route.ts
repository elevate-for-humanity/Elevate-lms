// pre-auth-registry: exempt — requireOwnedTaxReturn verifies the session and return ownership before any read or write.
import { NextRequest } from 'next/server';
import { taxJson } from '@/lib/tax-software/server/response';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { requireAdminClient } from '@/lib/supabase/admin';
import {
  recordTaxReturnEvent,
  requireOwnedTaxReturn,
} from '@/lib/tax-software/server/return-access';
import {
  OWN_PAYROLL_AMBIGUOUS_GATE,
  OWN_PAYROLL_NOT_FOUND_GATE,
  OWN_PAYROLL_NO_RUNS_GATE,
  OWN_PAYROLL_REVIEW_STEPS,
  W2_PAYROLL_PROVIDERS,
  startPayrollImport,
} from '@/lib/tax-software/payroll-import';
// Importing the adapter registers `own_payroll` as the connected
// provider on the seam (the firm's own payroll, employer-side access).
import { findOwnPayrollW2 } from '@/lib/tax-software/server/own-payroll-adapter';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * Payroll W-2 import attempts for one return. Starting an import with
 * the portal-document path issues the guided steps and tracks the
 * attempt until the existing W-2 confirm door closes it. Starting one
 * with Our own payroll performs the employer-side fetch against the
 * firm's own payroll records and returns the figures for the customer's
 * review — they still enter the return only through the confirm door.
 * Starting one with an outside network records the attempt as not
 * connected and returns the exact gate — no connection is ever faked,
 * and no payroll credential is ever requested or stored.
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
      note: p.note,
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

  if (started.status === 'own_payroll_fetch') {
    // Connected route: the firm's own payroll. The customer identifies
    // their payroll record (employee ID / reference or name as it
    // appears on their pay records) — that identification, on their own
    // return, is the consent; the start event below records it. The
    // fetch runs on the firm's employer-side access (service role);
    // figures come back for review and enter the return only through
    // the W-2 confirm door.
    const employeeRef =
      typeof body.employeeRef === 'string' ? body.employeeRef.trim().slice(0, 120) : '';
    if (!employeeRef) {
      return taxJson(
        {
          error:
            'Add your employee ID or the name exactly as it appears on your pay records, so we can find your W-2 in our payroll.',
        },
        { status: 400 },
      );
    }
    const adminDb = await requireAdminClient();
    const lookup = await findOwnPayrollW2(adminDb, {
      taxYear: taxReturn.tax_year,
      employerName,
      employeeRef,
    });
    if (lookup.found === false) {
      const gate =
        lookup.reason === 'ambiguous_employer'
          ? OWN_PAYROLL_AMBIGUOUS_GATE
          : lookup.reason === 'no_approved_runs'
            ? OWN_PAYROLL_NO_RUNS_GATE
            : OWN_PAYROLL_NOT_FOUND_GATE;
      const { data, error } = await supabase
        .from('tax_w2_imports')
        .insert({
          tax_return_id: taxReturn.id,
          user_id: user.id,
          provider_id: started.provider.id,
          status: 'provider_not_connected',
          employer_name: employerName,
          detail: { source: 'own_payroll', reason: lookup.reason, gate },
        })
        .select('id,provider_id,status,employer_name,created_at')
        .single();
      if (error) return taxJson({ error: 'Unable to start the import' }, { status: 500 });
      await recordTaxReturnEvent(supabase, {
        returnId: taxReturn.id,
        userId: user.id,
        eventType: 'w2_payroll_import_started',
        detail: { importId: data.id, providerId: started.provider.id, status: data.status, reason: lookup.reason },
      });
      return taxJson({ import: data, gate });
    }
    const { data, error } = await supabase
      .from('tax_w2_imports')
      .insert({
        tax_return_id: taxReturn.id,
        user_id: user.id,
        provider_id: started.provider.id,
        status: 'guided_steps_issued',
        employer_name: lookup.employerName,
        detail: {
          source: 'own_payroll',
          fetched: true,
          fields: lookup.fields,
          sourceRef: lookup.sourceRef,
        },
      })
      .select('id,provider_id,status,employer_name,created_at')
      .single();
    if (error) return taxJson({ error: 'Unable to start the import' }, { status: 500 });
    await recordTaxReturnEvent(supabase, {
      returnId: taxReturn.id,
      userId: user.id,
      eventType: 'w2_payroll_import_started',
      detail: {
        importId: data.id,
        providerId: started.provider.id,
        status: data.status,
        sourceRef: lookup.sourceRef,
      },
    });
    return taxJson({
      import: data,
      fields: lookup.fields,
      sourceRef: lookup.sourceRef,
      steps: OWN_PAYROLL_REVIEW_STEPS,
    });
  }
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
