import { describe, expect, it } from 'vitest';
import { apprenticeshipPaymentError } from '@/lib/programs/apprenticeship-payment-policy';
import { applyInterviewAnswer, createApplicationInterviewState, getNextApplicationInterviewQuestion, getRequiredInterviewFields, applicationInterviewReadyForSubmission, interviewStateToApplicationPayload } from '@/lib/paris/admissions/interview-engine';

// Owner rule (Elizabeth, 2026-11-28): a deposit may be asked ONLY of
// self-paying applicants. Apprenticeship tuition is normally self-pay, but a
// declared workforce-funding path is accepted and routed to Admissions
// review — never rejected, never rewritten to self-pay, never deposit-gated.
describe('apprenticeship funding policy (owner rule 2026-11-28)', () => {
  it.each(['wioa', 'wrg', 'fssa', 'jri', 'employer', 'employer_sponsored'])('accepts funded path %s for apprenticeship tuition', (method) => {
    expect(apprenticeshipPaymentError('nail-technician-apprenticeship', method)).toBeNull();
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
  it('retains declared WorkOne intake fields without advertising unverified beauty funding', () => {
    const state = createApplicationInterviewState('en');
    const required = getRequiredInterviewFields({ program: 'barber-apprenticeship', fundingSource: 'wioa', hasWorkOneReferral: 'yes' });
    expect(required).toContain('workoneCenter');
    state.answers = { ...Object.fromEntries(required.map((field) => [field, 'yes'])), program: 'barber-apprenticeship', fundingSource: 'wioa', hasWorkOneReferral: 'yes', workoneCenter: 'Indianapolis', hasHostShop: 'no' };
    state.confirmed = required;
    expect(applicationInterviewReadyForSubmission(state)).toBe(true);
    const asking = createApplicationInterviewState('en');
    asking.answers = { ...Object.fromEntries(required.map((field) => [field, 'yes'])), program: 'barber-apprenticeship', fundingSource: '', hasWorkOneReferral: 'yes', workoneCenter: 'Indianapolis' };
    asking.confirmed = required.filter((field) => field !== 'fundingSource');
    const question = getNextApplicationInterviewQuestion(asking);
    expect(question?.field).toBe('fundingSource');
    const values = question?.options?.map((option) => option.value);
    expect(values).not.toContain('wioa');
    expect(values).not.toContain('wrg');
    expect(values).toContain('self_pay');
  });
  // The later Dec 4 program-specific rule governs the offered choices, not
  // preservation of a declared funding answer for admissions review.
  it.each([
    ['barber-apprenticeship', false, false],
    ['cosmetology-apprenticeship', false, false],
    ['esthetician-apprenticeship', false, false],
    ['nail-technician-apprenticeship', false, false],
    ['hvac-technician', true, true],
    ['cdl-training', false, true],
  ] as const)('offers only verified workforce choices for %s', (program, wioa, wrg) => {
    const asking = createApplicationInterviewState('en');
    const required = getRequiredInterviewFields({ program, fundingSource: '' });
    asking.answers = { ...Object.fromEntries(required.map((field) => [field, 'yes'])), program, fundingSource: '' };
    asking.confirmed = required.filter((field) => field !== 'fundingSource');
    const question = getNextApplicationInterviewQuestion(asking);
    expect(question?.field).toBe('fundingSource');
    const values = question?.options?.map((option) => option.value) ?? [];
    expect(values.includes('wioa')).toBe(wioa);
    expect(values.includes('wrg')).toBe(wrg);
    expect(values).toContain('self_pay');
    expect(values).toContain('payment_plan');
    expect(values).toContain('employer');
    expect(values).toContain('not_sure');
  });
  it('accepts a typed funded choice for an apprentice and keeps it in the payload', () => {
    const state = createApplicationInterviewState('en');
    state.answers.program = 'esthetician-apprenticeship';
    const accepted = applyInterviewAnswer(state, 'fundingSource', 'wioa', true);
    expect(accepted.answers.fundingSource).toBe('wioa');
    expect(interviewStateToApplicationPayload(accepted).fundingType).toBe('wioa');
    const selfPay = applyInterviewAnswer(state, 'fundingSource', 'self_pay', true);
    expect(interviewStateToApplicationPayload(selfPay).fundingType).toBe('self_pay');
  });
});
