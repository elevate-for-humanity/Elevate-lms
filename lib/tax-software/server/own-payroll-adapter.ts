/**
 * Own-payroll W-2 adapter (Dec 27, 2026) — the first connected provider
 * on the payroll-import seam, per the owner's ruling of the same day:
 * her own payroll is hooked up first, on her own employer-side access.
 * No partner agreement, no new vendor, no credential ever requested
 * from the customer.
 *
 * Two payrolls are "ours":
 *  1. The firm's own payroll engine (lib/payroll/supersonic-2026.ts over
 *     sfc_payroll_companies / sfc_payroll_runs) — payroll the office runs
 *     for its clients. THIS adapter reads it: a customer's W-2 totals are
 *     the tax-year sum of their approved-run calculation lines, computed
 *     by aggregateOwnPayrollW2 in the engine's own terms. Access is the
 *     platform's service role; the tables grant service_role only, and
 *     the lookup is scoped to companies in that ledger — nothing outside
 *     it is reachable from here.
 *  2. QuickBooks Online Payroll — where the owner's own businesses run
 *     payroll. Her QuickBooks connection (platform vault, runtime scope)
 *     already verifies her Employee records through the Accounting API.
 *     Intuit exposes the W-2 figures themselves only through the
 *     QuickBooks Payroll API, enabled per Intuit app; that single
 *     in-account enablement is the named remaining step
 *     (QUICKBOOKS_PAYROLL_API_STEP) and is deliberately NOT papered over
 *     here — a lookup that finds no ledger record reports not-found and
 *     the route answers with the honest gate.
 *
 * The customer's consent is the import start itself: they identify
 * their payroll record (employee reference or name as it appears on
 * their pay records) on their own return, and the start is recorded as
 * a tax_return_event by the route. Figures returned here still enter
 * the return only through POST /api/tax/w2/confirm — the customer
 * reviews and confirms every figure against their issued W-2.
 */
import { z } from 'zod';
import { requireAdminClient } from '@/lib/supabase/admin';
import { employeePayrollSchema } from '@/lib/payroll/supersonic-2026';
import {
  aggregateOwnPayrollW2,
  mapW2FieldsToConfirmPayload,
  ownPayrollLinesFromRuns,
  registerW2ProviderAdapter,
  type OwnPayrollRunShape,
  type W2ProviderAdapter,
} from '@/lib/tax-software/payroll-import';

type AdminDb = Awaited<ReturnType<typeof requireAdminClient>>;

export type OwnPayrollLookup =
  | {
      found: true;
      fields: Record<string, string | number | null>;
      sourceRef: string;
      employerName: string;
      runCount: number;
    }
  | {
      found: false;
      reason: 'employee_ref_required' | 'not_on_own_payroll' | 'ambiguous_employer' | 'no_approved_runs';
    };

const norm = (v: string) => v.trim().toLowerCase();

const employeesSchema = z.array(employeePayrollSchema);

/**
 * Find one employee's W-2 totals in the firm's own payroll ledger.
 * Matches the employee by payroll reference or full name (the two
 * identifiers the ledger stores — it holds no SSNs, by design) inside a
 * company matched by legal name and/or by the office's business EIN.
 */
export async function findOwnPayrollW2(
  db: AdminDb,
  input: { taxYear: number; employerName?: string | null; employerEin?: string | null; employeeRef: string },
): Promise<OwnPayrollLookup> {
  const ref = norm(input.employeeRef ?? '');
  if (!ref) return { found: false, reason: 'employee_ref_required' };
  const employerName = input.employerName ? norm(input.employerName) : '';
  const employerEin = (input.employerEin ?? '').replace(/\D/g, '');

  const { data: companies, error } = await db
    .from('sfc_payroll_companies')
    .select('id,office_id,legal_name,employees')
    .limit(200);
  if (error) throw new Error('OWN_PAYROLL_READ_FAILED');
  if (!companies?.length) return { found: false, reason: 'not_on_own_payroll' };

  // When an EIN is supplied, restrict to companies whose office carries
  // it (tax_offices.business_ein) — the same EIN the W-2 is issued under.
  let einOfficeIds: Set<string> | null = null;
  if (employerEin) {
    const { data: offices } = await db
      .from('tax_offices')
      .select('id,business_ein')
      .not('business_ein', 'is', null);
    einOfficeIds = new Set(
      (offices ?? [])
        .filter((o) => String(o.business_ein ?? '').replace(/\D/g, '') === employerEin)
        .map((o) => o.id as string),
    );
  }

  const matches: Array<{ company: (typeof companies)[number]; employeeId: string }> = [];
  for (const company of companies) {
    if (einOfficeIds && !einOfficeIds.has(company.office_id as string)) continue;
    if (employerName) {
      const legal = norm(String(company.legal_name ?? ''));
      if (legal !== employerName && !legal.includes(employerName) && !employerName.includes(legal)) continue;
    }
    const parsed = employeesSchema.safeParse(company.employees ?? []);
    if (!parsed.success) continue;
    const employee = parsed.data.find(
      (e) => norm(e.reference) === ref || norm(e.name) === ref,
    );
    if (employee) matches.push({ company, employeeId: employee.id });
  }
  if (!matches.length) return { found: false, reason: 'not_on_own_payroll' };
  const companyIds = new Set(matches.map((m) => m.company.id as string));
  if (companyIds.size > 1) return { found: false, reason: 'ambiguous_employer' };
  const { company, employeeId } = matches[0];

  const { data: runs, error: runsError } = await db
    .from('sfc_payroll_runs')
    .select('id,period_start,input,calculation')
    .eq('company_id', company.id)
    .eq('status', 'approved_for_export')
    .gte('period_start', `${input.taxYear}-01-01`)
    .lte('period_start', `${input.taxYear}-12-31`)
    .order('period_start', { ascending: true });
  if (runsError) throw new Error('OWN_PAYROLL_READ_FAILED');

  const lines = ownPayrollLinesFromRuns(
    (runs ?? []) as unknown as OwnPayrollRunShape[],
    employeeId,
  );
  if (!lines.length) return { found: false, reason: 'no_approved_runs' };

  const { data: office } = await db
    .from('tax_offices')
    .select('business_ein')
    .eq('id', company.office_id)
    .maybeSingle();

  const fields = mapW2FieldsToConfirmPayload({
    employerEin: (office?.business_ein as string | null) ?? null,
    employerName: String(company.legal_name),
    ...aggregateOwnPayrollW2(lines),
  });
  return {
    found: true,
    fields,
    sourceRef: `own_payroll:sfc:${company.id}:${lines.length} approved run lines, TY${input.taxYear}`,
    employerName: String(company.legal_name),
    runCount: lines.length,
  };
}

/**
 * The seam registration: with this module loaded (the w2-import route
 * imports it), `own_payroll` is the connected provider and
 * startPayrollImport routes starts to the employer-side fetch.
 */
export const ownPayrollAdapter: W2ProviderAdapter = {
  providerId: 'own_payroll',
  async fetchW2({ taxYear, employerEin, employeeConsentRef }) {
    const db = await requireAdminClient();
    const result = await findOwnPayrollW2(db, {
      taxYear,
      employerEin,
      employeeRef: employeeConsentRef,
    });
    if (result.found === false) {
      throw new Error(`OWN_PAYROLL_NOT_FOUND:${result.reason}`);
    }
    return { fields: result.fields, sourceRef: result.sourceRef };
  },
};

registerW2ProviderAdapter(ownPayrollAdapter);
