import { describe, expect, it } from 'vitest';
import { appendCourseTutorTurn, courseTutorRequestSchema, formatCourseTutorQuestion } from '@/lib/ai-instructor/course-tutor-history';
describe('course tutor bounded practice context', () => {
  it('accepts a single-digit response and preserves its previous exercise', () => {
    const history = [{ question: 'Give me a practice example', answer: 'What is 3 plus 2?' }];
    const parsed = courseTutorRequestSchema.parse({ question: '5', history });
    expect(formatCourseTutorQuestion('Approved source', parsed.question, parsed.history)).toContain('What is 3 plus 2?');
    expect(parsed.question).toBe('5');
  });
  it('accepts original requests without history and rejects empty and oversized input', () => {
    expect(courseTutorRequestSchema.parse({ question: 'Explain this' }).history).toEqual([]);
    expect(courseTutorRequestSchema.safeParse({ question: ' ' }).success).toBe(false);
    expect(courseTutorRequestSchema.safeParse({ question: 'x', history: Array.from({length: 4}, () => ({question:'q', answer:'a'})) }).success).toBe(false);
    expect(courseTutorRequestSchema.safeParse({ question: 'x', history: [{question:'q',answer:'a'.repeat(6001)}] }).success).toBe(false);
  });
  it('retains only the latest three pairs and the final practice question', () => {
    let history: Array<{question:string;answer:string}> = [];
    for (let i=0;i<5;i++) history = appendCourseTutorTurn(history, {question:String(i),answer:'x'.repeat(7000)+' What next?'});
    expect(history.map(turn=>turn.question)).toEqual(['2','3','4']);
    expect(history.every(turn=>turn.answer.length===6000 && turn.answer.endsWith('What next?'))).toBe(true);
  });
});
