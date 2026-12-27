import { describe, it, expect } from 'vitest';
import { writeFileSync } from 'node:fs';
import {
  FORM_1040SS_ORDERS,
  FORM_4868_ORDERS,
  mapExtensionRequest2026,
  mapSelfEmploymentReturn2026,
} from '@/lib/tax-software/mef/extension-documents';
import { serializeMefReturn2026 } from '@/lib/tax-software/mef/serialize-return';
import { TY2026_1040_FORM_REGISTRY } from '@/lib/tax-software/form-registry-2026';
import type { TaxDependent } from '@/lib/tax-software/mef/family-types';

const configuration = {
  softwareId: '00000000',
  efin: '000000',
  createdAt: '2027-01-15T12:00:00Z',
  signatureDate: '2027-01-15',
  taxpayerPin: '12345',
  priorYearAgi: 0,
  publicIp: '8.8.8.8',
  authorizationRecorded: true,
};

/* ATS scenario 7 (TY2026): Teresa Morehouse, Form 4868 with a $4,000
 * electronic payment — routing 012345672, checking account 1234567. */
const extensionFixture = {
  profile: {
    firstName: 'Teresa',
    lastName: 'Morehouse',
    ssn: '400001042',
    birthDate: '1985-04-12',
    address: { line1: '100 West Gate Street', city: 'Sunset Valley', state: 'TX', zip: '76801' },
  },
  configuration,
  estimate: { totalTaxLiability: 6500, totalPayments: 2000 },
  payment: {
    routingNumber: '012345672',
    accountNumber: '1234567',
    accountType: 'checking' as const,
    amount: 4000,
    requestedPaymentDate: '2027-03-25',
    taxpayerDaytimePhone: '8004446543',
  },
  deviceId: '0123456789ABCDEF0123456789ABCDEF01234567',
  vendorControlNum: 'SFCATS2026TEST01',
};

describe('Form 4868 mapping', () => {
  it('maps the scenario 7 extension with its electronic payment', () => {
    const mapped = mapExtensionRequest2026(extensionFixture);
    expect(mapped.balanceDue).toBe(4500);
    expect(mapped.irsFields['@attributes'].returnVersion).toBe('2026v4.0');
    expect(mapped.irsFields.ReturnData['@attributes'].documentCnt).toBe(2);
    expect(mapped.atsAccepted).toBe(false);
    const xml = serializeMefReturn2026(mapped.irsFields, {
      returnVersion: '2026v4.0',
      orders: FORM_4868_ORDERS,
    });
    expect(xml).toContain('<TotalTaxLiabilityAmt>6500</TotalTaxLiabilityAmt>');
    expect(xml).toContain('<BalanceDueAmt>4500</BalanceDueAmt>');
    expect(xml).toContain('<TaxpayerIsPayingAmt>4000</TaxpayerIsPayingAmt>');
    expect(xml).toContain('<RoutingTransitNum>012345672</RoutingTransitNum>');
    expect(xml).toContain('<RequestedPaymentDt>2027-03-25</RequestedPaymentDt>');
    expect(xml.indexOf('<IRS4868')).toBeLessThan(xml.indexOf('<IRSPayment'));
    if (process.env.IRS_TEST_4868_XML_PATH)
      writeFileSync(process.env.IRS_TEST_4868_XML_PATH, xml, { mode: 0o600 });
  });
  it('omits the payment record when nothing is paid with the request', () => {
    const mapped = mapExtensionRequest2026({ ...extensionFixture, payment: undefined });
    expect(mapped.irsFields.ReturnData.IRSPayment).toBeUndefined();
    expect(
      (mapped.irsFields.ReturnData.IRS4868 as Record<string, unknown>).TaxpayerIsPayingAmt,
    ).toBeUndefined();
  });
  it('rejects a payment larger than the balance due', () => {
    expect(() =>
      mapExtensionRequest2026({
        ...extensionFixture,
        payment: { ...extensionFixture.payment, amount: 4501 },
      }),
    ).toThrow('cannot exceed the balance due');
  });
  it('rejects a malformed filing device identifier', () => {
    expect(() => mapExtensionRequest2026({ ...extensionFixture, deviceId: 'XYZ' })).toThrow(
      'device identifier',
    );
  });
});

/* ATS scenario 8 (TY2026): Lucas Diaz of Ponce, PR — Form 1040-SS with
 * Schedule SE tax, $3,000 applied from the prior-year return, and three
 * qualifying children for the bona fide resident ACTC (Part II). */
const child = (
  firstName: string,
  ssn: string,
  birthDate: string,
  relationship: TaxDependent['relationship'],
): TaxDependent => ({
  firstName,
  lastName: 'Diaz',
  ssn,
  birthDate,
  relationship,
  claimedAsDependent: true,
  qualifiesChildTaxCredit: true,
  qualifiesOtherDependentCredit: false,
  qualifiesEic: false,
  monthsLivedWithTaxpayer: 12,
  livedInUsOverHalfYear: false,
  studentUnder24: false,
  permanentlyDisabled: false,
});
const ssFixture = {
  profile: {
    firstName: 'Lucas',
    lastName: 'Diaz',
    ssn: '400001041',
    birthDate: '1987-02-14',
    address: { line1: '2119 URB Los Olmos', city: 'Ponce', state: 'PR', zip: '00731-1235' },
  },
  configuration,
  territory: 'PUERTO RICO' as const,
  financial: {
    filingStatus: 'single' as const,
    selfEmploymentTax: 4000,
    estimatedTaxPayments: 3000,
    actc: {
      qualifyingChildren: 3,
      otherDependents: 0,
      modifiedAgi: 20000,
      ssnRequirementsMet: true,
      withheldSocialSecurityMedicare: 500,
      additionalMedicareTaxOnMedicareWages: 0,
      additionalMedicareTaxWithheld: 0,
    },
  },
  qualifyingChildren: [
    child('Lucas', '400001074', '2016-04-16', 'SON'),
    child('Julissa', '400001072', '2017-08-19', 'DAUGHTER'),
    child('Dylan', '400001073', '2018-09-13', 'SON'),
  ],
};

describe('Form 1040-SS mapping', () => {
  it('computes Part I totals and the Part II ACTC for scenario 8', () => {
    const mapped = mapSelfEmploymentReturn2026(ssFixture);
    const l = mapped.calculation.lines;
    expect(l['7']).toBe(4000);
    expect(l['10']).toBe(2500);
    expect(l['12a']).toBe(5500);
    expect(l['13']).toBe(1500);
    expect(l['14a']).toBe(1500);
    expect(mapped.calculation.actc?.oneHalfSeTax).toBe(2000);
    expect(mapped.calculation.actc?.line18).toBe(2500);
    expect(mapped.atsAccepted).toBe(false);
    const xml = serializeMefReturn2026(mapped.irsFields, {
      returnVersion: '2026v5.0',
      orders: FORM_1040SS_ORDERS,
    });
    expect(xml).toContain('<CommonwealthOrTerritoryCd>PUERTO RICO</CommonwealthOrTerritoryCd>');
    expect(xml).toContain('<SelfEmploymentTaxAmt>4000</SelfEmploymentTaxAmt>');
    expect(xml).toContain('<AdditionalChildTaxCreditAmt>2500</AdditionalChildTaxCreditAmt>');
    expect(xml).toContain('<TotalPaymentsAmt>5500</TotalPaymentsAmt>');
    if (process.env.IRS_TEST_1040SS_XML_PATH)
      writeFileSync(process.env.IRS_TEST_1040SS_XML_PATH, xml, { mode: 0o600 });
  });
  it('rejects ACTC child details that do not match the worksheet', () => {
    expect(() =>
      mapSelfEmploymentReturn2026({ ...ssFixture, qualifyingChildren: ssFixture.qualifyingChildren.slice(0, 2) }),
    ).toThrow('must match the reviewed ACTC worksheet');
  });
  it('omits the ACTC group when no worksheet is supplied', () => {
    const mapped = mapSelfEmploymentReturn2026({
      ...ssFixture,
      financial: { filingStatus: 'single', selfEmploymentTax: 4000 },
      qualifyingChildren: undefined,
    });
    expect(
      (mapped.irsFields.ReturnData.IRS1040SS as Record<string, unknown>).ACTCBonaFideResidentsGrp,
    ).toBeUndefined();
    expect(mapped.calculation.lines['10']).toBe(0);
  });
});

describe('TY2026 form registry coverage for generated documents', () => {
  it.each(['1040SS', '8888', 'SCHEDULE_1', 'SCHEDULE_2', 'SCHEDULE_EIC', 'SCHEDULE_8812', '4868'])(
    'registers %s as MeF-generated',
    (code) => {
      const entry = TY2026_1040_FORM_REGISTRY.find((f) => f.code === code);
      expect(entry?.mef).toBe(true);
    },
  );
});
