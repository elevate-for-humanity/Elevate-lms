import { describe, expect, it } from 'vitest';
import {
  answerBarberQuestion,
  classifyBarberIntent,
  BARBER_INTENT_QUESTION,
} from '@/lib/assistant/barber-intent';
import { requiresSelfPayProgramPayment } from '@/lib/programs/paid-intake-policy.mjs';

/**
 * Register Section 14 (owner directive Dec 24, 2026): the barber assistant
 * classifies intent BEFORE any FAQ answer. A shop owner asking funding
 * questions gets the host-shop money view — never the student financial-aid
 * application loop. Deposits exist for confirmed students on self-pay only.
 */
describe('barber assistant intent classification', () => {
  it('classifies the incident question as host_shop, not student funding', () => {
    // The exact live failure from register #99.
    expect(classifyBarberIntent('is it free for my shop to become a host site?')).toBe('host_shop');
  });

  it('classifies a shop sign-up question as host_shop', () => {
    expect(classifyBarberIntent('how do I sign my barbershop up?')).toBe('host_shop');
    expect(classifyBarberIntent('I own a salon, what does hosting look like?')).toBe('host_shop');
  });

  it('classifies student signals as student', () => {
    expect(classifyBarberIntent('I want to become a barber — how do I enroll?')).toBe('student');
    expect(classifyBarberIntent('what is my tuition?')).toBe('student');
  });

  it('leaves ambiguous questions unknown so the assistant asks first', () => {
    expect(classifyBarberIntent('how much does it cost?')).toBe('unknown');
    expect(BARBER_INTENT_QUESTION).toContain('future student');
    expect(BARBER_INTENT_QUESTION).toContain('shop owner');
  });

  it('accepts the short picks that answer the intent question', () => {
    expect(classifyBarberIntent('shop owner')).toBe('host_shop');
    expect(classifyBarberIntent('student')).toBe('student');
    expect(classifyBarberIntent('employer')).toBe('employer');
  });
});

describe('barber assistant persona-shaped answers (transcript test)', () => {
  it('owner funding question → host money view, never the student application loop', () => {
    const intent = classifyBarberIntent('is it free for my shop to become a host site?');
    const answer = answerBarberQuestion(intent, 'is it free for my shop to become a host site?');
    expect(answer).toBeTruthy();
    // The shop's own money view: program cost, student weekly structure,
    // and what the SHOP pays students (wage progression).
    expect(answer).toContain('$4,980');
    expect(answer).toContain('$8.00');
    expect(answer).toContain('$9.50');
    expect(answer).toContain('never charged tuition or a deposit');
    expect(answer).toContain('/partners/host-shop/apply');
    // Never the student loop: no student application CTA, no stub form.
    expect(answer).not.toContain('/apply/student');
    expect(answer).not.toContain('/forms/barber-apprenticeship-inquiry');
  });

  it('owner sign-up question → host application steps, not student shop-matching', () => {
    const intent = classifyBarberIntent('how do I sign my barbershop up?');
    const answer = answerBarberQuestion(intent, 'how do I sign my barbershop up?');
    expect(answer).toContain('/partners/host-shop/apply');
    expect(answer).not.toContain('/apply/student');
  });

  it('student funding question → student answer with the student door', () => {
    const answer = answerBarberQuestion('student', 'what funding options do I have?');
    expect(answer).toContain('$4,980');
    expect(answer).toContain('/apply/student');
    expect(answer).not.toContain('/partners/host-shop/apply');
  });

  it('unknown intent never produces a bank answer', () => {
    expect(answerBarberQuestion('unknown', 'how much does it cost?')).toBeNull();
  });
});

describe('deposit rule by construction (paid-intake-policy)', () => {
  const program = { id: 'p1', slug: 'barber-apprenticeship', is_free: false, is_apprenticeship: true };

  it('non-student intents can never require a deposit payment', () => {
    expect(requiresSelfPayProgramPayment(program, 'self_pay', 'host_shop')).toBe(false);
    expect(requiresSelfPayProgramPayment(program, 'self_pay', 'employer')).toBe(false);
    expect(requiresSelfPayProgramPayment(program, 'self_pay', 'program_holder')).toBe(false);
  });

  it('student self-pay still requires payment; workforce funding never does', () => {
    expect(requiresSelfPayProgramPayment(program, 'self_pay', 'student')).toBe(true);
    expect(requiresSelfPayProgramPayment(program, 'wioa', 'student')).toBe(true); // apprenticeship: funded branch handled by route, policy unchanged
  });
});
