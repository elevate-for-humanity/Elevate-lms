import { describe, expect, it } from 'vitest';
import {
  evaluateProgramExperience,
  type ExperienceLesson,
} from '@/lib/lms/program-experience-coverage';
import { BUSINESS_OPERATIONS_SIMULATION } from '@/lib/lms/simulations/business-simulation';
import { EPA608_MANIFOLD_GAUGE_SIMULATION } from '@/lib/lms/manifold-gauge-simulation';
import { FORKLIFT_INSPECTION_LOAD_SIMULATION } from '@/lib/lms/forklift-simulation';

const lesson = (experience: unknown, extra: Partial<ExperienceLesson> = {}): ExperienceLesson => ({
  id: 'lesson-1',
  title: 'Pricing decisions',
  is_published: true,
  lesson_type: 'lesson',
  content_json: { experience },
  ...extra,
});

describe('program-wide authored learning evidence', () => {
  it('keeps a title-only shell, arbitrary 3D marker and scenario prompt from masquerading as a simulation', () => {
    const result = evaluateProgramExperience({
      lessons: [
        lesson({
          knowledgeChecks: [{}],
          exercises: [{ title: 'Practice' }],
          simulation: { title: '3D lab', threeD: true },
          scenario: { title: 'Situation' },
          practicalTask: { title: 'Assignment', rubric: [] },
        }),
      ],
      assignments: [{ id: 'empty', title: 'Assignment' }],
    });
    expect(result.interactiveLessons).toBe(0);
    expect(result.simulationLessons).toBe(0);
    expect(result.rubricLessons).toBe(0);
    expect(result.meaningfulAssignments).toBe(0);
    expect(result.emptyAssignments).toBe(1);
    expect(result.gaps.find((gap) => gap.kind === 'interaction')).toMatchObject({
      lessonId: 'lesson-1',
      lessonTitle: 'Pricing decisions',
    });
    expect(result.runtimeVerification).toBe('required');
  });

  it('counts source-authored tasks without claiming runtime or 3D acceptance', () => {
    const result = evaluateProgramExperience({
      lessons: [
        lesson({
          knowledgeChecks: [{ prompt: 'Which choice?', options: ['A', 'B'] }],
          exercises: [{ instructions: ['Work the case'], expectedArtifact: 'Budget with working' }],
          practicalTask: {
            instructions: ['Prepare the budget'],
            rubric: [{ criterion: 'Reconciles figures' }],
          },
          simulation: BUSINESS_OPERATIONS_SIMULATION,
        }),
      ],
      assignments: [
        {
          id: 'a',
          title: 'Budget',
          instructions: 'Submit your budget and explain your assumptions',
        },
      ],
      workbookSections: [{ id: 's', lesson_id: 'lesson-1' }],
    });
    expect(result).toMatchObject({
      publishedLessons: 1,
      interactiveLessons: 1,
      exerciseLessons: 1,
      simulationLessons: 1,
      sourceWired3DScenarioLessons: 1,
      rubricLessons: 1,
      meaningfulAssignments: 1,
      linkedWorkbookSections: 1,
      evidenceLevel: 'authored-content-only',
      runtimeVerification: 'required',
    });
    expect(result.gaps).toHaveLength(1);
    expect(result.gaps[0].kind).toBe('verification');
  });

  it('recognizes the existing equipment schemas while rejecting a named but empty equipment shell', () => {
    const result = evaluateProgramExperience({
      lessons: [
        lesson({ simulation: EPA608_MANIFOLD_GAUGE_SIMULATION }),
        lesson({ simulation: FORKLIFT_INSPECTION_LOAD_SIMULATION }, { id: 'lesson-2' }),
        lesson(
          { simulation: { title: 'Equipment', simulator: 'manifold-gauge-charging' } },
          { id: 'lesson-3' },
        ),
      ],
      assignments: [],
    });
    expect(result.simulationLessons).toBe(2);
    expect(result.interactiveLessons).toBe(2);
  });

  it('does not count a draft lesson, its linked workbook, or its assignment as published experience', () => {
    const result = evaluateProgramExperience({
      lessons: [lesson({ simulation: BUSINESS_OPERATIONS_SIMULATION }, { is_published: false })],
      assignments: [
        { id: 'a', lesson_id: 'lesson-1', title: 'Budget', instructions: 'Submit working' },
      ],
      workbookSections: [{ id: 's', lesson_id: 'lesson-1' }],
    });
    expect(result).toMatchObject({
      publishedLessons: 0,
      draftLessons: 1,
      simulationLessons: 0,
      meaningfulAssignments: 0,
      linkedWorkbookSections: 0,
    });
    expect(result.gaps.some((gap) => gap.kind === 'content')).toBe(true);
  });

  it('does not label an empty course record a completed or partner-delivered program', () => {
    const result = evaluateProgramExperience({ lessons: [], assignments: [] });
    expect(result.gaps.map((gap) => gap.kind)).toEqual([
      'content',
      'assignment',
      'simulation',
      'verification',
    ]);
    expect(result).not.toHaveProperty('complete');
  });

  it('exempts explicit final exams from the instructional interaction gap without counting their title as evidence', () => {
    const result = evaluateProgramExperience({
      lessons: [lesson({}, { lesson_type: 'final_exam' })],
      assignments: [],
    });
    expect(result.interactiveLessons).toBe(0);
    expect(result.gaps.some((gap) => gap.kind === 'interaction')).toBe(false);
  });

  it('counts fully described decision cases but rejects options without an authored question', () => {
    const result = evaluateProgramExperience({
      lessons: [
        lesson({
          scenario: {
            prompt: 'A shipment is late. What will you do?',
            options: ['Inspect records', 'Invent a receipt'],
          },
        }),
        lesson({ scenario: { options: ['A', 'B'] } }, { id: 'lesson-2' }),
      ],
      assignments: [],
    });
    expect(result.interactiveLessons).toBe(1);
    expect(result.gaps.find((gap) => gap.kind === 'interaction')?.lessonId).toBe('lesson-2');
  });
});
