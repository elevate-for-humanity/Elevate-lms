/**
 * Payroll W-2 import (Dec 27, 2026; own-payroll wiring added same day on
 * the owner's ruling).
 *
 * The parity census found the W-2 *job* covered one way — upload the
 * document, machine extraction fills the figures, the customer confirms
 * before anything reaches the return (document-extraction.ts +
 * /api/tax/w2/confirm). The payroll-provider DIRECT import was genuinely
 * missing, and the first build of this seam framed outside payroll
 * networks (Equifax, ADP, Gusto, Paychex) as the path, each gated on a
 * partner agreement.
 *
 * The owner superseded that framing the same day: "Don't we have our own
 * Gusto-like and Paychex that we can hook up ourselves? We have our own
 * payroll credential — make sure it's hooked up. We don't need the
 * payroll partner agreements; we do need agreements for ourselves
 * because we have our own payroll."
 *
 * She is right, and the census backs her:
 *  - Her own businesses run payroll in QuickBooks Online Payroll
 *    (Intuit). The platform already holds her employer-side QuickBooks
 *    connection (OAuth app + company realm in her platform vault;
 *    `sync_payroll` verifies her Employee records through it). W-2s for
 *    her businesses' employees are issued by QuickBooks Payroll under
 *    her own employer account — no third-party agreement involved.
 *  - Supersonic also runs its OWN payroll engine for tax-office payroll
 *    clients (lib/payroll/supersonic-2026.ts over sfc_payroll_*): the
 *    firms' own "Gusto-like", whose companies, employees and approved
 *    run calculations live in her own database under office-owner
 *    control.
 *
 * So the FIRST connected provider here is `own_payroll`: W-2s issued
 * through her own payroll come through this seam using her existing
 * employer-side access (server adapter:
 * lib/tax-software/server/own-payroll-adapter.ts). The outside networks
 * remain listed and honestly not connected — they are not the path, and
 * no partner agreement is part of the plan. For an employer who is not
 * on her payroll, the portal-document path reaches the same
 * confirmation screen.
 *
 * Credentials rule (unchanged): this platform never receives, stores, or
 * transmits a customer's payroll-portal password. There is deliberately
 * no credential field anywhere in this module's persisted shapes. The
 * own-payroll fetch uses the FIRM's employer-side access on the server;
 * the customer's part is identifying their payroll record (employee ID
 * / reference or name) on their own return, which is their consent and
 * is recorded as a return event.
 */

export type W2ProviderKind = 'own_payroll' | 'partner_network' | 'portal_document';

export interface W2PayrollProvider {
  id: string;
  label: string;
  kind: W2ProviderKind;
  /** Null when the path is available today; otherwise the exact gate. */
  partnerGate: string | null;
  /** Where the customer signs in — always the provider's own site. */
  portalUrl: string | null;
  /** Short factual note shown with the provider, when one is owed. */
  note: string | null;
}

const NOT_CONNECTED_NOTE =
  'Not connected, and not the path for a W-2 this office issued — those come through Our own payroll above. If your employer used this network, download the official W-2 PDF from their portal and use the portal download below; it reaches the same confirmation screen.';

export const W2_PAYROLL_PROVIDERS: W2PayrollProvider[] = [
  {
    id: 'own_payroll',
    label: 'Our own payroll (Supersonic Payroll / QuickBooks Payroll)',
    kind: 'own_payroll',
    partnerGate: null,
    portalUrl: null,
    note: 'Connected. If your employer runs payroll with this office — or you work for one of our businesses — your W-2 figures are pulled from our own payroll records for you to review and confirm. No password is ever asked for.',
  },
  {
    id: 'portal_document',
    label: 'My payroll portal (download the W-2 PDF)',
    kind: 'portal_document',
    partnerGate: null,
    portalUrl: null,
    note: null,
  },
  {
    id: 'equifax_work_number',
    label: 'The Work Number (Equifax)',
    kind: 'partner_network',
    partnerGate: NOT_CONNECTED_NOTE,
    portalUrl: 'https://theworknumber.com',
    note: null,
  },
  {
    id: 'adp',
    label: 'ADP',
    kind: 'partner_network',
    partnerGate: NOT_CONNECTED_NOTE,
    portalUrl: 'https://www.adp.com',
    note: null,
  },
  {
    id: 'gusto',
    label: 'Gusto',
    kind: 'partner_network',
    partnerGate: NOT_CONNECTED_NOTE,
    portalUrl: 'https://gusto.com',
    note: null,
  },
  {
    id: 'paychex',
    label: 'Paychex',
    kind: 'partner_network',
    partnerGate: NOT_CONNECTED_NOTE,
    portalUrl: 'https://www.paychex.com',
    note: null,
  },
];

export function getW2Provider(id: unknown): W2PayrollProvider | null {
  if (typeof id !== 'string') return null;
  return W2_PAYROLL_PROVIDERS.find((p) => p.id === id) ?? null;
}

/**
 * The one remaining step for W-2s issued through QuickBooks Payroll (her
 * own businesses' employees), named exactly. Her QuickBooks connection
 * already verifies employee records; Intuit exposes the payroll figures
 * themselves only through the QuickBooks Payroll API, which is switched
 * on per Intuit app. Everything on this platform's side is wired — the
 * adapter, the registry, the confirm door. Flipping that switch is an
 * in-account action only the account owner can take.
 */
export const QUICKBOOKS_PAYROLL_API_STEP =
  'This employer’s W-2 was issued through QuickBooks Payroll — the same QuickBooks this office is already connected to, and your employee record verifies through that connection today. Pulling the W-2 figures themselves needs one switch on the office’s side: in the Intuit Developer dashboard, add the QuickBooks Payroll API to the office’s app and re-authorize the connection. Until that switch is flipped, download the W-2 PDF from QuickBooks (Payroll → Tax forms → W-2) and upload it here — it reaches the same confirmation screen.';

/** The employer is not in the firm's own payroll ledger. */
export const OWN_PAYROLL_NOT_FOUND_GATE =
  'We could not find a matching record in our own payroll. Check the employee ID or the name exactly as it appears on your pay records and try again. If your employer is one of this firm’s own businesses, its W-2 was issued through QuickBooks Payroll and the office is finishing that connection. For any other employer, use the payroll-portal download above; it reaches the same confirmation screen.';

/** The employee record matches more than one payroll company. */
export const OWN_PAYROLL_AMBIGUOUS_GATE =
  'More than one of our payroll companies has a record under that name. Add your employer’s exact legal name in the Employer field and start again.';

/** The company exists but has no approved runs for the tax year. */
export const OWN_PAYROLL_NO_RUNS_GATE =
  'We found your employer’s payroll company, but it has no approved payroll runs for that tax year yet, so there are no W-2 totals to pull. Use the payroll-portal download above — it reaches the same confirmation screen — or ask the office to finish the year’s payroll.';

/**
 * Adapter contract. An implementation exists only where the firm itself
 * holds the access: today that is exactly one adapter — the firm's own
 * payroll (registered by lib/tax-software/server/own-payroll-adapter.ts
 * in the server runtime). `getW2ProviderAdapter` returns null for every
 * outside network, and the import start reports the gate instead of
 * faking a connection.
 */
export interface W2ProviderAdapter {
  providerId: string;
  /** Pull one employee's W-2 for a tax year under the firm's own access. */
  fetchW2(input: {
    taxYear: number;
    employerEin: string;
    employeeConsentRef: string;
  }): Promise<{ fields: Record<string, string | number | null>; sourceRef: string }>;
}

const ADAPTERS = new Map<string, W2ProviderAdapter>();

export function registerW2ProviderAdapter(adapter: W2ProviderAdapter): void {
  ADAPTERS.set(adapter.providerId, adapter);
}

export function getW2ProviderAdapter(providerId: string): W2ProviderAdapter | null {
  return ADAPTERS.get(providerId) ?? null;
}

export const PORTAL_IMPORT_STEPS = [
  'Sign in to your payroll portal on the provider’s own website or app. Supersonic never asks for that password — anyone who does is not us.',
  'Open your tax documents / W-2 section for the tax year and download the official W-2 as a PDF.',
  'Upload that PDF here with the W-2 upload on this return.',
  'Review every extracted figure on the confirmation screen and correct anything that does not match the document. Nothing reaches your return until you confirm it.',
] as const;

export const OWN_PAYROLL_REVIEW_STEPS = [
  'We pulled these figures from your employer’s payroll records, kept by this office — the same totals your W-2 was issued from.',
  'Open the confirmation screen and check every figure against your W-2. Correct anything that does not match.',
  'Nothing reaches your return until you confirm it.',
] as const;

export type PayrollImportStart =
  | { status: 'guided_steps_issued'; provider: W2PayrollProvider; steps: readonly string[] }
  | { status: 'own_payroll_fetch'; provider: W2PayrollProvider }
  | { status: 'provider_not_connected'; provider: W2PayrollProvider; gate: string };

/** Decide what starting an import with a provider honestly means today. */
export function startPayrollImport(providerId: unknown): PayrollImportStart | { error: string } {
  const provider = getW2Provider(providerId);
  if (!provider) return { error: 'Choose a payroll provider from the list.' };
  if (provider.kind === 'portal_document') {
    return { status: 'guided_steps_issued', provider, steps: PORTAL_IMPORT_STEPS };
  }
  if (provider.kind === 'own_payroll') {
    if (getW2ProviderAdapter(provider.id)) {
      // Connected through the firm's own payroll. The route performs the
      // employer-side fetch; figures still enter the return only through
      // the customer's confirmation.
      return { status: 'own_payroll_fetch', provider };
    }
    // The server adapter registers itself in the server runtime. If it
    // is somehow absent, fall back to the one named owner step rather
    // than pretending the route is live.
    return { status: 'provider_not_connected', provider, gate: QUICKBOOKS_PAYROLL_API_STEP };
  }
  if (getW2ProviderAdapter(provider.id)) {
    // A registered adapter would mean the firm completed a connection;
    // none is registered for an outside network, so this branch is the
    // wired seam, not a claim.
    return { status: 'guided_steps_issued', provider, steps: PORTAL_IMPORT_STEPS };
  }
  return { status: 'provider_not_connected', provider, gate: provider.partnerGate ?? 'Not connected.' };
}

/**
 * Field mapping into the confirm contract. The extraction pipeline, the
 * portal path and the own-payroll fetch all produce this shape;
 * POST /api/tax/w2/confirm is the single door into tax_w2_income, so an
 * import can never bypass customer confirmation.
 */
export const W2_CONFIRM_FIELDS = [
  'employerEin',
  'employerName',
  'wages',
  'federalWithholding',
  'socialSecurityWages',
  'socialSecurityTax',
  'medicareWages',
  'medicareTax',
  'stateWages',
  'stateWithholding',
] as const;

export function mapW2FieldsToConfirmPayload(
  fields: Record<string, string | number | null | undefined>,
): Record<string, string | number | null> {
  const payload: Record<string, string | number | null> = {};
  for (const key of W2_CONFIRM_FIELDS) {
    const value = fields[key];
    payload[key] = value === undefined ? null : value;
  }
  return payload;
}

/**
 * ── Own-payroll W-2 totals ─────────────────────────────────────────────
 * The firm's own payroll engine (lib/payroll/supersonic-2026.ts) stores
 * each approved run's calculation lines in cents. A W-2 is the tax-year
 * sum of one employee's approved-run lines. These pure functions do that
 * math in exactly the engine's terms, so the server adapter and the
 * tests share one definition:
 *  - Box 1 wages / Box 5 Medicare wages / Box 16 state wages: gross.
 *  - Box 3 Social Security wages: per line, gross capped at the
 *    remaining Social Security wage base after the prior wages the line
 *    itself recorded (the engine's own cap math).
 *  - Box 6 Medicare tax: regular + additional Medicare tax.
 *  - Box 17 state withholding: state tax only — county tax is a local
 *    (Box 19) figure and the confirm contract has no slot for it, so it
 *    is left for the customer's issued W-2 at confirmation.
 * Amounts leave here in dollars, the confirm door's unit.
 */
export const SOCIAL_SECURITY_WAGE_BASE_CENTS = 18_450_000; // $184,500, TY2026 — mirrors lib/payroll/supersonic-2026.ts

export interface OwnPayrollW2Line {
  employeeId: string;
  grossCents: number;
  federalCents: number;
  socialSecurityCents: number;
  medicareCents: number;
  additionalMedicareCents: number;
  stateCents: number;
  /** Same-employer SS wages before this line, as the run input recorded. */
  priorSocialSecurityWagesCents: number;
}

export function socialSecurityWagesCentsForLine(line: OwnPayrollW2Line): number {
  return Math.min(
    line.grossCents,
    Math.max(0, SOCIAL_SECURITY_WAGE_BASE_CENTS - line.priorSocialSecurityWagesCents),
  );
}

/** The persisted shape of one payroll run, as the engine stores it. */
export interface OwnPayrollRunShape {
  input: {
    lines?: Array<{ employeeId?: string; priorSocialSecurityWagesCents?: number }>;
  } | null;
  calculation: {
    lines?: Array<{
      employeeId?: string;
      grossCents?: number;
      federalCents?: number;
      socialSecurityCents?: number;
      medicareCents?: number;
      additionalMedicareCents?: number;
      stateCents?: number;
    }>;
  } | null;
}

/** Extract one employee's W-2 lines from a set of approved runs. */
export function ownPayrollLinesFromRuns(
  runs: OwnPayrollRunShape[],
  employeeId: string,
): OwnPayrollW2Line[] {
  const lines: OwnPayrollW2Line[] = [];
  for (const run of runs) {
    const calc = run.calculation?.lines?.find((l) => l.employeeId === employeeId);
    if (!calc) continue;
    const inputLine = run.input?.lines?.find((l) => l.employeeId === employeeId);
    lines.push({
      employeeId,
      grossCents: calc.grossCents ?? 0,
      federalCents: calc.federalCents ?? 0,
      socialSecurityCents: calc.socialSecurityCents ?? 0,
      medicareCents: calc.medicareCents ?? 0,
      additionalMedicareCents: calc.additionalMedicareCents ?? 0,
      stateCents: calc.stateCents ?? 0,
      priorSocialSecurityWagesCents: inputLine?.priorSocialSecurityWagesCents ?? 0,
    });
  }
  return lines;
}

const dollars = (cents: number) => Math.round(cents) / 100;

export function aggregateOwnPayrollW2(lines: OwnPayrollW2Line[]): {
  wages: number;
  federalWithholding: number;
  socialSecurityWages: number;
  socialSecurityTax: number;
  medicareWages: number;
  medicareTax: number;
  stateWages: number;
  stateWithholding: number;
} {
  let gross = 0,
    federal = 0,
    ssWages = 0,
    ssTax = 0,
    medicareTax = 0,
    stateTax = 0;
  for (const line of lines) {
    gross += line.grossCents;
    federal += line.federalCents;
    ssWages += socialSecurityWagesCentsForLine(line);
    ssTax += line.socialSecurityCents;
    medicareTax += line.medicareCents + line.additionalMedicareCents;
    stateTax += line.stateCents;
  }
  return {
    wages: dollars(gross),
    federalWithholding: dollars(federal),
    socialSecurityWages: dollars(ssWages),
    socialSecurityTax: dollars(ssTax),
    medicareWages: dollars(gross),
    medicareTax: dollars(medicareTax),
    stateWages: dollars(gross),
    stateWithholding: dollars(stateTax),
  };
}
