import { describe, it, expect } from 'vitest';
import { assertUniversalTeachingBlueprint, requireSourceTeachingTasks } from '../../lib/ultimate-course-builder/instructional/universal-teaching-policy.mjs';
import { INCLUSIVE_TEACHING_GUIDANCE } from '../../lib/ai-instructor/inclusive-teaching';

function lesson() {
  const objectiveIds = ['o1'];
  const segment = (stage: string) => ({ stage, text: 'Explain and demonstrate a step.', objectiveIds, visualRequirement: 'Show the record', teachingVisual: { steps: [{ label: 'Record', value: 'Enter 10' }] } });
  const activity = (type: string, prompt: string) => ({ type, prompt, feedback: 'Explain the correction', objectiveIds });
  return { objectives: [{ id: 'o1' }], segments: [segment('concept_explanation'), segment('instructor_example')], activities: [
    activity('guided_practice', 'Record a sale of 10'), activity('independent_practice','Record a purchase of 15'),
    activity('knowledge_check','Explain the change'), activity('remediation','Correct the error'), activity('reassessment','Record a payment of 20')
  ] };
}
describe('integrated inclusive teaching policy', () => {
  it('accepts an explained, visual, practiced and checked objective', () => expect(() => assertUniversalTeachingBlueprint(lesson())).not.toThrow());
  it('rejects an uncovered objective', () => { const b = lesson(); b.objectives.push({ id: 'o2' }); expect(() => assertUniversalTeachingBlueprint(b)).toThrow('BLUEPRINT_INCLUSIVE_EXPLANATION_REQUIRED:o2'); });
  it('rejects a text-only worked example', () => { const b = lesson(); b.segments[1].teachingVisual.steps = []; expect(() => assertUniversalTeachingBlueprint(b)).toThrow('BLUEPRINT_INCLUSIVE_WORKED_VISUAL_REQUIRED'); });
  it('rejects copied independent practice', () => { const b = lesson(); b.activities[1].prompt = ' RECORD a sale of 10! '; expect(() => assertUniversalTeachingBlueprint(b)).toThrow('BLUEPRINT_INCLUSIVE_FRESH_PRACTICE_REQUIRED'); });
  it('rejects missing remediation', () => { const b = lesson(); b.activities = b.activities.filter(a => a.type !== 'remediation'); expect(() => assertUniversalTeachingBlueprint(b)).toThrow('BLUEPRINT_INCLUSIVE_FEEDBACK_REQUIRED'); });
  it('instructs the tutor to teach, wait for an attempt and protect assessment integrity', () => { expect(INCLUSIVE_TEACHING_GUIDANCE).toContain('stop for their reply'); expect(INCLUSIVE_TEACHING_GUIDANCE).toContain('misconception'); expect(INCLUSIVE_TEACHING_GUIDANCE).toContain('reveal assessment keys'); });
});

describe('deterministic source teaching', () => {
  const evidence = () => ({ exampleEvidence: 'Record a $10 sale', procedureEvidence: '', practiceTasks: [{ prompt: 'Record sale', feedback: 'Revenue and cash increase' }, { prompt: 'Record purchase', feedback: 'Record the assets affected' }], questions: [{ question: 'Which account increases?', explanation: 'Cash increases' }, { question: 'Which accounts change?', explanation: 'Cash and equipment' }] });
  it('chooses separate source-backed tasks', () => expect(requireSourceTeachingTasks(evidence()).independent.prompt).toBe('Record purchase'));
  it('blocks reuse of the same task', () => { const e = evidence(); e.practiceTasks[1].prompt = 'RECORD SALE!'; expect(() => requireSourceTeachingTasks(e)).toThrow('SOURCE_DISTINCT_TASKS_REQUIRED'); });
  it('blocks placeholder-only source', () => { const e = evidence(); e.exampleEvidence = ''; expect(() => requireSourceTeachingTasks(e)).toThrow('SOURCE_WORKED_EXAMPLE_REQUIRED'); });
  it('blocks duplicate checks', () => { const e = evidence(); e.questions[1].question = e.questions[0].question; expect(() => requireSourceTeachingTasks(e)).toThrow('SOURCE_CHECKS_AND_FEEDBACK_REQUIRED'); });
});
