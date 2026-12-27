/**
 * Payroll-network W-2 import (Dec 27, 2026).
 *
 * The parity census found the W-2 *job* covered one way — upload the
 * document, machine extraction fills the figures, the customer confirms
 * before anything reaches the return (document-extraction.ts +
 * /api/tax/w2/confirm). The payroll-provider DIRECT import (employer /
 * payroll lookup, Drake's "W-2 Imports" variant) was genuinely missing.
 *
 * This module is the provider seam. Reality, stated in the types:
 * payroll networks are partner-gated. Equifax (The Work Number), ADP,
 * Gusto and Paychex each require a partner/reseller agreement and API
 * credentials that only the firm owner can obtain — no adapter here
 * pretends to connect without one. The one path this platform controls
 * end to end today is the portal-document path: the customer signs in on
 * the payroll provider's OWN site (their credentials never touch this
 * platform), downloads the official W-2 PDF, and it enters the existing
 * extraction + confirm-before-use pipeline, tracked as an import.
 *
 * Credentials rule: this platform never receives, stores, or transmits a
 * customer's payroll-portal password. There is deliberately no
 * credential field anywhere in this module's persisted shapes.
 */

export type W2ProviderKind = 'partner_network' | 'portal_document';

export interface W2PayrollProvider {
  id: string;
  label: string;
  kind: W2ProviderKind;
  /** Null when the path is available today; otherwise the exact gate. */
  partnerGate: string | null;
  /** Where the customer signs in — always the provider's own site. */
  portalUrl: string | null;
}

export const W2_PAYROLL_PROVIDERS: W2PayrollProvider[] = [
  {
    id: 'portal_document',
    label: 'My payroll portal (download the W-2 PDF)',
    kind: 'portal_document',
    partnerGate: null,
    portalUrl: null,
  },
  {
    id: 'equifax_work_number',
    label: 'The Work Number (Equifax)',
    kind: 'partner_network',
    partnerGate:
      'Requires a firm partner agreement with Equifax Verification Services and API credentials issued to Supersonic Fast Cash. Owner to obtain; the adapter seam is ready for the credentials.',
    portalUrl: 'https://theworknumber.com',
  },
  {
    id: 'adp',
    label: 'ADP',
    kind: 'partner_network',
    partnerGate:
      'Requires an ADP Marketplace / partner integration agreement and client-consented data access issued to Supersonic Fast Cash. Owner to obtain; the adapter seam is ready for the credentials.',
    portalUrl: 'https://www.adp.com',
  },
  {
    id: 'gusto',
    label: 'Gusto',
    kind: 'partner_network',
    partnerGate:
      'Requires a Gusto partner API agreement and per-client authorization issued to Supersonic Fast Cash. Owner to obtain; the adapter seam is ready for the credentials.',
    portalUrl: 'https://gusto.com',
  },
  {
    id: 'paychex',
    label: 'Paychex',
    kind: 'partner_network',
    partnerGate:
      'Requires a Paychex partner integration agreement and API credentials issued to Supersonic Fast Cash. Owner to obtain; the adapter seam is ready for the credentials.',
    portalUrl: 'https://www.paychex.com',
  },
];

export function getW2Provider(id: unknown): W2PayrollProvider | null {
  if (typeof id !== 'string') return null;
  return W2_PAYROLL_PROVIDERS.find((p) => p.id === id) ?? null;
}

/**
 * Adapter contract for a future partner connection. An implementation
 * exists only when the firm holds that network's agreement + credentials;
 * until then `getW2ProviderAdapter` returns null and the import start
 * reports the gate instead of faking a connection.
 */
export interface W2ProviderAdapter {
  providerId: string;
  /** Pull one employee's W-2 for a tax year under the firm's agreement. */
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

export type PayrollImportStart =
  | { status: 'guided_steps_issued'; provider: W2PayrollProvider; steps: readonly string[] }
  | { status: 'provider_not_connected'; provider: W2PayrollProvider; gate: string };

/** Decide what starting an import with a provider honestly means today. */
export function startPayrollImport(providerId: unknown): PayrollImportStart | { error: string } {
  const provider = getW2Provider(providerId);
  if (!provider) return { error: 'Choose a payroll provider from the list.' };
  if (provider.kind === 'portal_document') {
    return { status: 'guided_steps_issued', provider, steps: PORTAL_IMPORT_STEPS };
  }
  if (getW2ProviderAdapter(provider.id)) {
    // A registered adapter means the firm completed the partner agreement;
    // the route performs the consented fetch. No adapter is registered in
    // the codebase today, so this branch is the wired seam, not a claim.
    return { status: 'guided_steps_issued', provider, steps: PORTAL_IMPORT_STEPS };
  }
  return { status: 'provider_not_connected', provider, gate: provider.partnerGate ?? 'Partner agreement required.' };
}

/**
 * Field mapping into the confirm contract. The extraction pipeline and a
 * future partner adapter both produce this shape; POST /api/tax/w2/confirm
 * is the single door into tax_w2_income, so an import can never bypass
 * customer confirmation.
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
