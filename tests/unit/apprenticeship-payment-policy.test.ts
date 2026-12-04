import { describe, expect, it } from 'vitest';
import { apprenticeshipPaymentError } from '@/lib/programs/apprenticeship-payment-policy';
import { applyInterviewAnswer, createApplicationInterviewState, getNextApplicationInterviewQuestion, getRequiredInterviewFields, applicationInterviewReadyForSubmission, interviewStateToApplicationPayload } from '@/lib/paris/admissions/interview-engine';

// Owner rule (Elizabeth, 2026-11-28): a deposit may be asked ONLY of
// self-paying applicants. Apprenticeship tuition is normally self-pay, but a
// declared workforce-funding path is accepted and routed to Admissions
// review — never rejected, never rewritten to self-pay, never deposit-gated.
//
// Exception (Elizabeth, 2026-12-04): beauty apprenticeships — barber,
// cosmetology, esthetician, and nail technician — are self-pay ONLY.
// WIOA / WorkOne / Workforce Ready Grant funding is not available for them,
// so a workforce-funding declaration for one of those programs IS rejected.
describe('apprenticeship funding policy (owner rule 2026-11-28)', () => {
  it.each(['wioa', 'wrg', 'fssa', 'jri', 'employer', 'employer_sponsored'])('accepts funded path %s for apprenticeship tuition', (method) => {
    expect(apprenticeshipPaymentError('culinary-apprenticeship', method)).toBeNull();
  });
  it.each(['self_pay', 'self-pay', 'payment_plan', 'bnpl'])('accepts self-pay repayment method %s', (method) => {
    expect(apprenticeshipPaymentError('barber-apprenticeship', method)).toBeNull();
  });
  it('rejects an unrecognized funding value for an apprenticeship', () => {
    expect(apprenticeshipPaymentError('barber-apprenticeship', 'lottery_winnings')).toMatch(/workforce funding/i);
  });
  // Phase 3.2 flag 4 (Devin, confirmed live 2026-12-01): both forms offer a
  // "not sure yet" choice, but apprenticeship intake rejected it with a 400
  // while non-apprenticeship intake persisted it. Undecided is not a payment
  // path — it must be accepted, never deposit-gated, never rewritten.
  it.each(['not_sure', 'not sure', 'not-sure', 'unsure', 'undecided', 'not_sure_yet'])('accepts undecided funding value %s for apprenticeship intake', (method) => {
    expect(apprenticeshipPaymentError('barber-apprenticeship', method)).toBeNull();
  });
  it('does not change evidenced non-apprenticeship funding paths', () => {
    expect(apprenticeshipPaymentError('cdl-training', 'wrg')).toBeNull();
  });
  it.each(['wioa', 'wrg', 'workone'])('rejects workforce funding %s for every beauty apprenticeship', (method) => {
    for (const program of ['barber-apprenticeship', 'cosmetology-apprenticeship', 'esthetician-apprenticeship', 'nail-technician-apprenticeship']) {
      expect(apprenticeshipPaymentError(program, method)).toMatch(/self-pay only/i);
    }
  });
  it('rejects workforce funding for beauty program aliases', () => {
    expect(apprenticeshipPaymentError('barber', 'wioa')).toMatch(/self-pay only/i);
    expect(apprenticeshipPaymentError('manicurist', 'wrg')).toMatch(/self-pay only/i);
    expect(apprenticeshipPaymentError('esthetics', 'workone')).toMatch(/self-pay only/i);
  });
  it.each(['jri', 'employer', 'employer_sponsored', 'not_sure'])('still accepts non-workforce funding %s for beauty apprenticeships', (method) => {
    expect(apprenticeshipPaymentError('barber-apprenticeship', method)).toBeNull();
  });
  it('offers funded applicants the full funding options, including WorkOne fields', () => {
    const state = createApplicationInterviewState('en');
    const required = getRequiredInterviewFields({ program: 'hvac-technician', fundingSource: 'wioa', hasWorkOneReferral: 'yes' });
    expect(required).toContain('workoneCenter');
    state.answers = { ...Object.fromEntries(required.map((field) => [field, 'yes'])), program: 'hvac-technician', fundingSource: 'wioa', hasWorkOneReferral: 'yes', workoneCenter: 'Indianapolis', hasHostShop: 'no' };
    state.confirmed = required;
    expect(applicationInterviewReadyForSubmission(state)).toBe(true);
    const asking = createApplicationInterviewState('en');
    asking.answers = { ...Object.fromEntries(required.map((field) => [field, 'yes'])), program: 'hvac-technician', fundingSource: '', hasWorkOneReferral: 'yes', workoneCenter: 'Indianapolis' };
    asking.confirmed = required.filter((field) => field !== 'fundingSource');
    const question = getNextApplicationInterviewQuestion(asking);
    expect(question?.field).toBe('fundingSource');
    expect(question?.options?.map((option) => option.value)).toContain('wioa');
    expect(question?.options?.map((option) => option.value)).toContain('self_pay');
  });
  it('does not offer WIOA / WorkOne funding in the PARIS interview for beauty apprenticeships', () => {
    const asking = createApplicationInterviewState('en');
    const required = getRequiredInterviewFields({ program: 'barber-apprenticeship', fundingSource: '', hasHostShop: 'no' });
    asking.answers = { ...Object.fromEntries(required.map((field) => [field, 'yes'])), program: 'barber-apprenticeship', fundingSource: '' };
    asking.confirmed = required.filter((field) => field !== 'fundingSource');
    const question = getNextApplicationInterviewQuestion(asking);
    expect(question?.field).toBe('fundingSource');
    const values = question?.options?.map((option) => option.value) ?? [];
    expect(values).not.toContain('wioa');
    expect(values).not.toContain('wrg');
    expect(values).toContain('self_pay');
    expect(values).toContain('employer');
  });
  it('accepts a typed funded choice for a non-beauty apprentice and keeps it in the payload', () => {
    const state = createApplicationInterviewState('en');
    state.answers.program = 'culinary-apprenticeship';
    const accepted = applyInterviewAnswer(state, 'fundingSource', 'wioa', true);
    expect(accepted.answers.fundingSource).toBe('wioa');
    expect(interviewStateToApplicationPayload(accepted).fundingType).toBe('wioa');
    const selfPay = applyInterviewAnswer(state, 'fundingSource', 'self_pay', true);
    expect(interviewStateToApplicationPayload(selfPay).fundingType).toBe('self_pay');
  });
  it('rejects a typed WIOA choice for a beauty apprentice in the PARIS interview', () => {
    const state = createApplicationInterviewState('en');
    state.answers.program = 'esthetician-apprenticeship';
    const rejected = applyInterviewAnswer(state, 'fundingSource', 'wioa', true);
    expect(rejected.answers.fundingSource).toBe('');
    const selfPay = applyInterviewAnswer(state, 'fundingSource', 'self_pay', true);
    expect(selfPay.answers.fundingSource).toBe('self_pay');
    expect(interviewStateToApplicationPayload(selfPay).fundingType).toBe('self_pay');
  });
});
