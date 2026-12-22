import { describe, expect, it } from 'vitest';
import { applyInterviewAnswer, confirmPendingInterviewAnswer, createApplicationInterviewState, getNextApplicationInterviewQuestion } from '@/lib/paris/admissions/interview-engine';

describe('PARIS interview first answer saves', () => {
  it('saves firstName on first submit', () => {
    let s = createApplicationInterviewState('en');
    s = applyInterviewAnswer(s, 'firstName', 'Michelle', false);
    expect(s.pendingConfirmation).toBeNull();
    expect(s.answers.firstName).toBe('Michelle');
    expect(getNextApplicationInterviewQuestion(s)?.field).toBe('lastName');
  });

  it('keeps the confirm gate only for applicationCertification', () => {
    let s = createApplicationInterviewState('en');
    s = applyInterviewAnswer(s, 'applicationCertification', 'yes', false);
    expect(s.pendingConfirmation).toEqual({ field: 'applicationCertification', value: 'yes' });
    s = confirmPendingInterviewAnswer(s);
    expect(s.answers.applicationCertification).toBe('yes');
  });
});
