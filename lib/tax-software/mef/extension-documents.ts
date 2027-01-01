import { isIP } from 'node:net';
import type { IrsAddress, IrsNode, MefConfiguration, MefProfile } from './return-xml';
import {
  calculateForm1040SS2026,
  type Form1040SSInput,
} from '../calculation/form-1040ss-2026';
import { irsDollars } from '../calculation/federal-1040-2026';
import type { TaxDependent } from './family-types';

/**
 * MeF document builders for the two return families the core 1040 mapper does
 * not cover: Form 4868 (extension requests, Return4868.xsd, version 2026v4.0)
 * and Form 1040-SS (U.S. Self-Employment Tax Return, Return1040SS.xsd, version
 * 2026v5.0). Built to the same standard as mapFederalReturn2026: calculated
 * amounts only, signature authorization required before export, and output
 * intended for byte-exact local XSD validation (scripts/tax-ats.mjs validate).
 * Pair each mapper with serializeMefReturn2026 using the order tables exported
 * below — these families' ReturnData sequences differ from the 1040 family's.
 */

const name = (s: string) => s.trim().replace(/\s+/g, ' ').toUpperCase();
const control = (s: string) =>
  name(s)
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 4);
const address = (a: IrsAddress): IrsNode => ({
  AddressLine1Txt: name(a.line1),
  ...(a.line2 ? { AddressLine2Txt: name(a.line2) } : {}),
  CityNm: name(a.city),
  StateAbbreviationCd: a.state.toUpperCase(),
  ZIPCd: a.zip.replace(/-/g, ''),
});
const ssn = (s: string) => {
  const v = s.replace(/-/g, '');
  if (!/^\d{9}$/.test(v)) throw new Error('Complete taxpayer identification before export');
  return v;
};
const validPin = (value: string | undefined) =>
  typeof value === 'string' && /^\d{5}$/.test(value) && value !== '00000';
const validDate = (value: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === value;
};
function checkConfiguration(profile: MefProfile, c: MefConfiguration, joint: boolean) {
  if (!/^\d{8}$/.test(c.softwareId) || !/^\d{6}$/.test(c.efin))
    throw new Error('Valid IRS Software ID and EFIN are required for export');
  if (!c.authorizationRecorded || !validPin(c.taxpayerPin))
    throw new Error('Record the taxpayer signature authorization before export');
  if (!validDate(c.signatureDate))
    throw new Error('A valid signature date is required before export');
  if (joint && (!profile.spouse || !validPin(c.spousePin)))
    throw new Error('Joint returns require spouse details and signature');
  if (!joint && c.spousePin !== undefined)
    throw new Error('Spouse signature is only supported for a joint return');
  if (!isIP(c.publicIp)) throw new Error('Valid filing connection address is required');
}
function filerNode(profile: MefProfile): IrsNode {
  const p = profile;
  return {
    PrimarySSN: ssn(p.ssn),
    ...(p.spouse ? { SpouseSSN: ssn(p.spouse.ssn) } : {}),
    NameLine1Txt: name(
      `${p.firstName} ${p.lastName}${p.spouse ? ` & ${p.spouse.firstName} ${p.spouse.lastName}` : ''}`,
    ),
    PrimaryNameControlTxt: control(p.lastName),
    ...(p.spouse ? { SpouseNameControlTxt: control(p.spouse.lastName) } : {}),
    USAddress: address(p.address),
  };
}
function selfSelectPinGrp(profile: MefProfile, c: MefConfiguration): IrsNode {
  return {
    PrimaryBirthDt: profile.birthDate,
    ...(profile.spouse ? { SpouseBirthDt: profile.spouse.birthDate } : {}),
    PrimaryPriorYearAGIAmt: c.priorYearAgi,
    ...(profile.spouse ? { SpousePriorYearAGIAmt: c.spousePriorYearAgi ?? 0 } : {}),
  };
}

/* ------------------------------------------------------------------ */
/* Form 4868 — Application for Automatic Extension of Time to File     */
/* ------------------------------------------------------------------ */

export type ExtensionPayment = {
  routingNumber: string;
  accountNumber: string;
  accountType: 'checking' | 'savings';
  /** Amount the taxpayer is paying with the extension request (Form 4868 line 7). */
  amount: number;
  /** Requested payment (debit) date, YYYY-MM-DD. */
  requestedPaymentDate: string;
  taxpayerDaytimePhone: string;
};
export type ExtensionEstimate = {
  /** Line 4: estimate of total tax liability for the tax year. */
  totalTaxLiability: number;
  /** Line 5: total payments already made toward the tax year. */
  totalPayments: number;
  taxpayerAbroad?: boolean;
  nonresidentNoWithholding?: boolean;
  declaredDisaster?: boolean;
};
export const FORM_4868_RETURN_VERSION = '2026v4.0';
export const FORM_4868_ORDERS: Record<string, string[]> = {
  ReturnData: [
    'IRS4868',
    'IRSPayment',
    'IRSESPayment',
    'BinaryAttachment',
    'SPRUniqueDataStatement',
    'GeneralDependencySmall',
  ],
  // The 4868 header's FilingSecurityInformation is the flat IP/device group,
  // not the 1040 family's submission-creation/filing groups.
  'ReturnHeader/FilingSecurityInformation': [
    'IPAddress',
    'IPDt',
    'IPTm',
    'IPTimezoneCd',
    'DeviceId',
    'VendorControlNum',
  ],
  IRS4868: [
    'TotalTaxLiabilityAmt',
    'TotalPaymentsAmt',
    'BalanceDueAmt',
    'TaxpayerIsPayingAmt',
    'TaxpayerAbroadInd',
    'NonresWithNoWagesSubjToWhInd',
    'StateOrFedDeclaredDisasterInd',
  ],
  IRSPayment: [
    'RoutingTransitNum',
    'BankAccountNum',
    'BankAccountTypeCd',
    'PaymentAmt',
    'RequestedPaymentDt',
    'TaxpayerDaytimePhoneNum',
  ],
};

export function mapExtensionRequest2026(input: {
  profile: MefProfile;
  configuration: MefConfiguration;
  estimate: ExtensionEstimate;
  payment?: ExtensionPayment;
  /** Filing-security data the 4868 header requires (40/64-hex device id and
   *  the 16-character vendor control number assigned to the transmitter). */
  deviceId: string;
  vendorControlNum: string;
}) {
  const { profile: p, configuration: c, estimate: e } = input;
  const joint = Boolean(p.spouse);
  checkConfiguration(p, c, joint);
  if (!/^([A-F0-9]{40}|[A-F0-9]{64})$/.test(input.deviceId))
    throw new Error('A valid filing device identifier is required for Form 4868');
  if (!/^[A-Za-z0-9]{16}$/.test(input.vendorControlNum))
    throw new Error('A valid 16-character vendor control number is required for Form 4868');
  const liability = irsDollars(e.totalTaxLiability),
    payments = irsDollars(e.totalPayments);
  if (liability < 0 || payments < 0)
    throw new Error('Extension estimates cannot be negative');
  const balanceDue = Math.max(0, liability - payments);
  const payment = input.payment;
  if (payment) {
    if (
      !/^\d{9}$/.test(payment.routingNumber) ||
      !/^\d{1,17}$/.test(payment.accountNumber) ||
      !Number.isInteger(payment.amount) ||
      payment.amount <= 0
    )
      throw new Error('Invalid extension payment account or amount');
    if (!validDate(payment.requestedPaymentDate))
      throw new Error('A valid requested payment date is required for the extension payment');
    if (!/^\d{10}$/.test(payment.taxpayerDaytimePhone.replace(/-/g, '')))
      throw new Error('A valid taxpayer daytime phone number is required for the extension payment');
    if (payment.amount > balanceDue)
      throw new Error('Extension payment cannot exceed the balance due');
  }
  const documents: Record<string, IrsNode | IrsNode[]> = {
    IRS4868: {
      '@attributes': { documentId: 'F4868' },
      TotalTaxLiabilityAmt: liability,
      TotalPaymentsAmt: payments,
      BalanceDueAmt: balanceDue,
      ...(payment ? { TaxpayerIsPayingAmt: payment.amount } : {}),
      ...(e.taxpayerAbroad ? { TaxpayerAbroadInd: 'X' } : {}),
      ...(e.nonresidentNoWithholding ? { NonresWithNoWagesSubjToWhInd: 'X' } : {}),
      ...(e.declaredDisaster ? { StateOrFedDeclaredDisasterInd: 'X' } : {}),
    },
  };
  if (payment) {
    // The payment that accompanies an extension request is an IRSPayment
    // (electronic funds withdrawal on a requested date). IRSESPayment is the
    // estimated-tax installment document — its due date is an enumeration of
    // installment dates and cannot carry an extension payment date.
    documents.IRSPayment = {
      '@attributes': { documentId: 'PMT' },
      RoutingTransitNum: payment.routingNumber,
      BankAccountNum: payment.accountNumber,
      BankAccountTypeCd: payment.accountType === 'checking' ? '1' : '2',
      PaymentAmt: payment.amount,
      RequestedPaymentDt: payment.requestedPaymentDate,
      TaxpayerDaytimePhoneNum: payment.taxpayerDaytimePhone.replace(/-/g, ''),
    };
  }
  const header: IrsNode = {
    '@attributes': { binaryAttachmentCnt: 0 },
    ReturnTs: c.createdAt,
    TaxYr: 2026,
    TaxPeriodBeginDt: '2026-01-01',
    TaxPeriodEndDt: '2026-12-31',
    SoftwareId: c.softwareId,
    SoftwareVersionNum: '2026.1',
    OriginatorGrp: { EFIN: c.efin, OriginatorTypeCd: 'OnlineFiler' },
    SelfSelectPINGrp: selfSelectPinGrp(p, c),
    PINTypeCd: 'Self-Select On-Line',
    JuratDisclosureCd: 'Form 4868',
    PrimarySignaturePIN: c.taxpayerPin,
    ...(c.spousePin ? { SpouseSignaturePIN: c.spousePin } : {}),
    PrimarySignatureDt: c.signatureDate,
    ...(c.spousePin ? { SpouseSignatureDt: c.signatureDate } : {}),
    ReturnTypeCd: '4868',
    Filer: filerNode(p),
    FilingSecurityInformation: {
      IPAddress:
        isIP(c.publicIp) === 4 ? { IPv4AddressTxt: c.publicIp } : { IPv6AddressTxt: c.publicIp },
      IPDt: c.signatureDate,
      DeviceId: input.deviceId,
      VendorControlNum: input.vendorControlNum,
    },
  };
  const documentCount = Object.values(documents).reduce(
    (n, d) => n + (Array.isArray(d) ? d.length : 1),
    0,
  );
  return {
    irsFields: {
      '@attributes': { returnVersion: FORM_4868_RETURN_VERSION },
      ReturnHeader: header,
      ReturnData: { '@attributes': { documentCnt: documentCount }, ...documents } as IrsNode,
    },
    balanceDue,
    atsAccepted: false as const,
  };
}

/* ------------------------------------------------------------------ */
/* Form 1040-SS — U.S. Self-Employment Tax Return                      */
/* ------------------------------------------------------------------ */

export type TerritoryCd =
  | 'PUERTO RICO'
  | 'U.S. VIRGIN ISLANDS (USVI)'
  | 'GUAM'
  | 'AMERICAN SAMOA'
  | 'COMMONWEALTH OF THE NORTHERN MARIANA ISLANDS (CNMI)';
export const FORM_1040SS_RETURN_VERSION = '2026v5.0';
export const FORM_1040SS_ORDERS: Record<string, string[]> = {
  ReturnData: [
    'IRS1040SS',
    'IRS1040ScheduleH',
    'IRS1040ScheduleSE',
    'IRS1040ScheduleC',
    'IRS1040Schedule3A',
    'IRS1040ScheduleF',
    'IRS1040ScheduleLEP',
    'IRS499W2PR',
    'IRS4137',
    'IRS4562',
    'IRS4562B',
    'IRS8829',
    'IRS8862',
    'IRS8867',
    'IRS8888',
    'IRS8919',
    'IRS8959',
    'IRS8990',
    'IRS8994',
    'IRS9000',
    'IRS9465',
    'IRSFormT',
    'IRSW2AS',
    'IRSW2GU',
    'IRSW2VI',
    'IRSPayment',
    'IRSESPayment',
    'GeneralDependencySmall',
    'GeneralDependencyMedium',
    'SPRUniqueDataStatement',
    'BinaryAttachment',
  ],
  IRS1040SS: [
    'SpanishLanguageInd',
    'CorrectedReturnInd',
    'SupersededReturnInd',
    'ChangeDt',
    'AddressChangeInd',
    'FiledPursuantToSect30191002Ind',
    'DeceasedInd',
    'PrimaryDeathDt',
    'SpouseDeathDt',
    'OtherInd',
    'SpecialConditionTxt',
    'CommonwealthOrTerritoryCd',
    'CommonwealthOrTerritoryTxt',
    'NRASpouseTreatedAsResidentGrp',
    'VirtualCurAcquiredDurTYInd',
    'FilerQuestionInd',
    'SpouseQuestionInd',
    'IndividualReturnFilingStatusCd',
    'SpouseNm',
    'NRALiteralCd',
    'QualifyingHOHNm',
    'QualifyingHOHSSN',
    'MoreDependentsInd',
    'QualifyingChildInfoGrp',
    'SelfEmploymentTaxAmt',
    'HouseholdEmploymentTaxAmt',
    'AddlSelfEmploymentTaxAmt',
    'TotalAMRRTTaxAmt',
    'SocSecMedicareTaxUnrptdTipAmt',
    'UncollectedSocSecTaxOnTipsAmt',
    'UncollectedSocSecMedTaxAmt',
    'UncollectedSocSecMedTaxGTLIAmt',
    'TotAddnlEmplmnOtherTxsAmt',
    'TotalTaxAmt',
    'EstimatedTaxPaymentsAmt',
    'FormerSpouseSSN',
    'RequestForExtensionAmt',
    'AddlMedcrRRTTaxWithholdingAmt',
    'ExSocSecTaxWithheldAmt',
    'SubtotalPaymentsAndCreditsAmt',
    'USCtznUSNatlQlfyAlienAmt',
    'TotalPaymentsAmt',
    'OverpaidAmt',
    'RefundAmt',
    'Form8888Ind',
    'RoutingTransitNum',
    'BankAccountTypeCd',
    'DepositorAccountNum',
    'AppliedToEsTaxAmt',
    'OwedAmt',
    'ThirdPartyDesigneeInd',
    'ThirdPartyDesigneeNm',
    'ThirdPartyDesigneePhoneNum',
    'ThirdPartyDesigneePIN',
    'PowerOfAttorneySignedByInd',
    'PowerOfAttorneyNm',
    'SurvivingSpouseInd',
    'PersonalRepresentativeInd',
    'NonPaidPreparerCd',
    'RefundProductCd',
    'RefundProductCodeTxt',
    'ACTCBonaFideResidentsGrp',
  ],
  'IRS1040SS/QualifyingChildInfoGrp': [
    'QualifyingChildFirstNm',
    'QualifyingChildLastNm',
    'QualifyingChildNameControlTxt',
    'QualifyingChildIdentifyingNum',
    'IdentityProtectionPIN',
    'ChildRelationshipCd',
  ],
  'IRS1040SS/ACTCBonaFideResidentsGrp': [
    'QualifyingChildInd',
    'QlfyChildUnderAgeSSNCnt',
    'QlfyChildUnderAgeSSNLimtAmt',
    'ModifiedAGIAmt',
    'FilingStatusThresholdCd',
    'MAGIMoreThanThresholdInd',
    'MAGILessThresholdAmt',
    'ModifiedAGIPhaseOutAmt',
    'CalcQlfyChildUndAgeSSNLimtAmt',
    'OtherDependentCnt',
    'OtherDependentCreditAmt',
    'InitialACTCAmt',
    'ACTCOverPhaseOutLimitInd',
    'ACTCLimitAmt',
    'ACTCAfterLimitAmt',
    'OneHalfSelfEmploymentTaxAmt',
    'OneHalfAddnlMedicareTaxAmt',
    'TotalSEAddnlMedicareTaxAmt',
    'TotalSocSecAndMedcrWithheldAmt',
    'AdditionalMedicareTaxAmt',
    'TotalWthldUncollUnrptdTaxAmt',
    'TotalTaxLimitAmt',
    'AddnlMedicareTaxWithholdingAmt',
    'TotalTaxAfterLimitAmt',
    'ACTCTaxClaimInd',
    'ACTCTaxLimitAmt',
    'AdditionalChildTaxCreditAmt',
  ],
};

export function mapSelfEmploymentReturn2026(input: {
  profile: MefProfile;
  configuration: MefConfiguration;
  territory: TerritoryCd;
  financial: Form1040SSInput;
  /** Part I line 2 / Part II qualifying children (bona fide residents of
   *  Puerto Rico claiming the ACTC). Names/SSNs print on the form itself. */
  qualifyingChildren?: TaxDependent[];
  digitalAssetAnswer?: boolean;
  refundAccount?: { routingNumber: string; accountNumber: string; accountType: 'checking' | 'savings' };
  additionalIrsDocuments?: Record<string, IrsNode | IrsNode[]>;
}) {
  const { profile: p, configuration: c, financial: f } = input;
  const joint = f.filingStatus === 'married_joint';
  checkConfiguration(p, c, joint);
  if (joint && !p.spouse) throw new Error('Joint returns require spouse details and signature');
  if (!joint && p.spouse)
    throw new Error('Spouse details are only supported for a joint return');
  const result = calculateForm1040SS2026(f),
    l = result.lines;
  const children = input.qualifyingChildren ?? [];
  if (result.actc && children.length !== result.actc.qualifyingChildren)
    throw new Error('Qualifying child details must match the reviewed ACTC worksheet');
  const fields: IrsNode = {
    '@attributes': { documentId: 'F1040SS' },
    CommonwealthOrTerritoryCd: input.territory,
    VirtualCurAcquiredDurTYInd: input.digitalAssetAnswer ?? false,
    IndividualReturnFilingStatusCd: {
      single: '1',
      married_joint: '2',
      married_separate: '3',
      head_of_household: '4',
      qualifying_surviving_spouse: '5',
    }[f.filingStatus],
    ...(children.length
      ? {
          QualifyingChildInfoGrp: children.map((d) => ({
            QualifyingChildFirstNm: name(d.firstName),
            QualifyingChildLastNm: name(d.lastName),
            QualifyingChildNameControlTxt: control(d.lastName),
            QualifyingChildIdentifyingNum: ssn(d.ssn),
            ...(d.identityProtectionPin ? { IdentityProtectionPIN: d.identityProtectionPin } : {}),
            ChildRelationshipCd: d.relationship,
          })),
        }
      : {}),
    ...(children.length > 4 ? { MoreDependentsInd: 'X' } : {}),
    SelfEmploymentTaxAmt: l['3'],
    HouseholdEmploymentTaxAmt: l['4'],
    AddlSelfEmploymentTaxAmt: l['5a'],
    TotalAMRRTTaxAmt: l['5b'],
    SocSecMedicareTaxUnrptdTipAmt: l['6a'],
    UncollectedSocSecTaxOnTipsAmt: l['6b'],
    UncollectedSocSecMedTaxAmt: l['6c'],
    UncollectedSocSecMedTaxGTLIAmt: l['6d'],
    TotAddnlEmplmnOtherTxsAmt: l['6e'],
    TotalTaxAmt: l['7'],
    EstimatedTaxPaymentsAmt: l['8'],
    RequestForExtensionAmt: l['9'],
    AddlMedcrRRTTaxWithholdingAmt: l['11a'],
    ExSocSecTaxWithheldAmt: l['11b'],
    SubtotalPaymentsAndCreditsAmt: l['12a'],
    USCtznUSNatlQlfyAlienAmt: l['12b'],
    TotalPaymentsAmt: l['12c'],
    OverpaidAmt: l['13'],
    RefundAmt: l['14a'],
    ...(input.refundAccount
      ? {
          RoutingTransitNum: input.refundAccount.routingNumber,
          BankAccountTypeCd: input.refundAccount.accountType === 'checking' ? '1' : '2',
          DepositorAccountNum: input.refundAccount.accountNumber,
        }
      : {}),
    AppliedToEsTaxAmt: l['15'],
    OwedAmt: l['16'],
    ThirdPartyDesigneeInd: false,
    RefundProductCd: 'NO FINANCIAL PRODUCT',
  };
  if (input.refundAccount) {
    if (
      !/^\d{9}$/.test(input.refundAccount.routingNumber) ||
      !/^\d{1,17}$/.test(input.refundAccount.accountNumber)
    )
      throw new Error('Invalid refund account');
    if (!l['14a']) throw new Error('A refund account requires a calculated refund');
  }
  if (result.actc) {
    const a = result.actc;
    fields.ACTCBonaFideResidentsGrp = {
      QualifyingChildInd: a.qualifyingChildren > 0,
      QlfyChildUnderAgeSSNCnt: a.qualifyingChildren,
      QlfyChildUnderAgeSSNLimtAmt: a.childLimit,
      ModifiedAGIAmt: a.modifiedAgi,
      FilingStatusThresholdCd: String(a.threshold),
      MAGIMoreThanThresholdInd: a.magiAboveThreshold,
      MAGILessThresholdAmt: a.roundedExcess,
      ModifiedAGIPhaseOutAmt: a.phaseOut,
      CalcQlfyChildUndAgeSSNLimtAmt: a.qualifyingChildren * 2200,
      OtherDependentCnt: a.otherDependents,
      OtherDependentCreditAmt: a.otherDependents * 500,
      InitialACTCAmt: a.initial,
      ACTCOverPhaseOutLimitInd: a.initial > a.phaseOut,
      ACTCLimitAmt: a.afterPhaseOut,
      ACTCAfterLimitAmt: a.line11,
      OneHalfSelfEmploymentTaxAmt: a.oneHalfSeTax,
      OneHalfAddnlMedicareTaxAmt: a.oneHalfAddlMedicare,
      TotalSEAddnlMedicareTaxAmt: a.totalSeAddlMedicare,
      TotalSocSecAndMedcrWithheldAmt: a.withheldSocialSecurityMedicare,
      AdditionalMedicareTaxAmt: a.additionalMedicareTaxOnMedicareWages,
      TotalWthldUncollUnrptdTaxAmt: a.totalWithheldUncollectedUnreported,
      TotalTaxLimitAmt: a.line14,
      AddnlMedicareTaxWithholdingAmt: a.additionalMedicareTaxWithheld,
      TotalTaxAfterLimitAmt: a.line16,
      ACTCTaxClaimInd: a.line16 > l['11b'],
      ACTCTaxLimitAmt: a.line18,
      AdditionalChildTaxCreditAmt: a.additionalChildTaxCredit,
    };
  }
  const documents: Record<string, IrsNode | IrsNode[]> = { IRS1040SS: fields };
  for (const [key, value] of Object.entries(input.additionalIrsDocuments ?? {})) {
    if (key === 'IRS1040SS')
      throw new Error('Calculated core documents cannot be replaced');
    documents[key] = value;
  }
  const header: IrsNode = {
    '@attributes': { binaryAttachmentCnt: 0 },
    ReturnTs: c.createdAt,
    TaxYr: 2026,
    TaxPeriodBeginDt: '2026-01-01',
    TaxPeriodEndDt: '2026-12-31',
    SoftwareId: c.softwareId,
    SoftwareVersionNum: '2026.1',
    OriginatorGrp: { EFIN: c.efin, OriginatorTypeCd: 'OnlineFiler' },
    SelfSelectPINGrp: selfSelectPinGrp(p, c),
    PINTypeCd: 'Self-Select On-Line',
    JuratDisclosureCd: 'Online Self Select PIN',
    PrimarySignaturePIN: c.taxpayerPin,
    PrimarySignatureDt: c.signatureDate,
    ...(c.spousePin ? { SpouseSignaturePIN: c.spousePin, SpouseSignatureDt: c.signatureDate } : {}),
    ReturnTypeCd: '1040SS',
    Filer: filerNode(p),
    FilingSecurityInformation: {
      AtSubmissionCreationGrp: {
        IPAddress:
          isIP(c.publicIp) === 4 ? { IPv4AddressTxt: c.publicIp } : { IPv6AddressTxt: c.publicIp },
      },
    },
  };
  const documentCount = Object.values(documents).reduce(
    (n, d) => n + (Array.isArray(d) ? d.length : 1),
    0,
  );
  return {
    irsFields: {
      '@attributes': { returnVersion: FORM_1040SS_RETURN_VERSION },
      ReturnHeader: header,
      ReturnData: { '@attributes': { documentCnt: documentCount }, ...documents } as IrsNode,
    },
    calculation: result,
    atsAccepted: false as const,
  };
}
