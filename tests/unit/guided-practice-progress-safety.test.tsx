/**
 * Student progress safety — owner acceptance criterion (Dec 19, 2026):
 * "I don't want it to mess them up and make them start over."
 *
 * These tests seed a student with EXISTING completions and saved practice
 * answers, run the new guided-practice rendering/data path over them, and
 * assert that completions, positions, and saved answers are unchanged.
 */
import { fireEvent, render, screen, waitFor, within, cleanup } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import DigitalWorkbook from '@/components/lms/DigitalWorkbook';
import { splitWorkSteps, joinWorkSteps } from '@/lib/lms/workbook-workspace';
import { buildWeeklySyllabus } from '@/lib/lms/weekly-syllabus';
import { publicBlueprint } from '@/lib/ultimate-course-builder/testing/learner-test-policy';
import { publicStagedProgress } from '@/lib/ultimate-course-builder/testing/staged-manufacturing-simulation';
import { emptyWorkbookAnswers } from '@/lib/lms/workbook-validation';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const workbook = {
  id: 'book',
  slug: 'safety-fixture-workbook',
  title: 'Safety Fixture Workbook',
  program_id: 'program',
  cover_image: '/images/fixture.webp',
};
const sections = [1, 2].map((number) => ({
  id: `section-${number}`,
  workbook_id: 'book',
  section_number: number,
  title: `Study topic ${number}`,
  unit: 'Orientation',
  pdf_page: number * 2 + 3,
  prompts: [
    'Explain your learning goal.',
    'Describe a respectful response.',
    'Plan your next practice.',
  ],
  lesson_id: null,
}));

// A real student's saved work, written under the OLD blank-box format.
const legacyAnswers = {
  ...emptyWorkbookAnswers(),
  notes: 'My notes from before the change. I mention Step 1: loosely in prose.',
  practice1: 'First I greeted the client, then I checked the record twice.',
  practice2: 'I recorded the $750 invoice and explained why revenue counts once.',
  practice3: 'Next time I will reconcile the ledger before the statement.',
  nextGoal: 'Practice the month-end close until it is automatic for me.',
};

describe('workbook progress safety', () => {
  it('renders existing saved answers byte-identically and never saves without an edit', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        new Response(JSON.stringify({ section_id: 'section-1', version: 4 }), { status: 200 }),
      );
    vi.stubGlobal('fetch', fetchMock);
    render(
      <DigitalWorkbook
        accountId="existing-student"
        workbook={workbook}
        sections={sections}
        responses={[
          {
            section_id: 'section-1',
            answers: legacyAnswers,
            reviewed: true,
            version: 3,
            updated_at: '2026-12-18T00:00:00Z',
          },
        ]}
        readOnly={false}
      />,
    );
    const region = screen.getByRole('region', { name: '1. Study topic 1' });
    // Notes screen shows the saved notes exactly as stored.
    expect(within(region).getByRole('textbox')).toHaveProperty('value', legacyAnswers.notes);
    // Walk every screen: practice fields show the legacy text byte-for-byte
    // in the classic single box (legacy mode — no step re-formatting).
    const expectedScreens = [legacyAnswers.practice1, legacyAnswers.practice2, legacyAnswers.practice3, legacyAnswers.nextGoal];
    for (let i = 0; i < expectedScreens.length; i++) {
      fireEvent.click(within(region).getByRole('button', { name: 'Next', exact: true }));
      await waitFor(() =>
        expect(screen.getByRole('progressbar', { name: 'Section screens' })).toHaveAttribute(
          'value',
          String(i + 2),
        ),
      );
      const box = within(region).getAllByRole('textbox')[0];
      expect(box).toHaveProperty('value', expectedScreens[i]);
    }
    // No edit was made, so the save path must never have fired: the stored
    // record (answers + reviewed + version) is exactly as it was.
    expect(fetchMock).not.toHaveBeenCalled();
    // The section was already reviewed, so chapter progression stays open.
    expect(screen.getByRole('button', { name: 'Next chapter', exact: true })).toBeEnabled();
  });

  it('treats prose mentioning steps as legacy text, never re-formatting it', () => {
    const labels = ['Work the problem step by step', 'Show each step of your work', 'Check your result and explain it'];
    expect(splitWorkSteps(legacyAnswers.notes, labels).mode).toBe('legacy');
    expect(splitWorkSteps(legacyAnswers.practice1, labels).mode).toBe('legacy');
  });

  it('round-trips new step-structured work losslessly', () => {
    const labels = ['Set up', 'Do the work', 'Check it'];
    const entries = ['', 'Set up the worksheet first.', 'Entered both sides.\nStep 9: not a real header', 'Totals match.'];
    const stored = joinWorkSteps(entries, labels);
    const parsed = splitWorkSteps(stored, labels);
    expect(parsed.mode).toBe('steps');
    if (parsed.mode === 'steps') {
      expect(parsed.entries).toEqual(entries);
      expect(joinWorkSteps(parsed.entries, labels)).toBe(stored);
    }
  });
});

describe('weekly syllabus progress safety', () => {
  it('keeps every completed lesson completed and changes no lesson state', () => {
    const lessons = Array.from({ length: 63 }, (_, i) => ({
      id: `lesson-${i + 1}`,
      title: `Lesson ${i + 1}`,
      completed: i < 17, // an in-progress student: 17 done, rest untouched
    }));
    const snapshot = JSON.parse(JSON.stringify(lessons));
    const plan = buildWeeklySyllabus({ lessons, totalWeeks: 8 });
    const completedInPlan = plan.weeks
      .flatMap((w) => w.lessons)
      .filter((l) => l.completed)
      .map((l) => l.id);
    expect(completedInPlan).toEqual(lessons.filter((l) => l.completed).map((l) => l.id));
    expect(plan.weeks.flatMap((w) => w.lessons).map((l) => l.id)).toEqual(lessons.map((l) => l.id));
    expect(lessons).toEqual(snapshot); // input not mutated
  });
});

describe('staged blueprint progress safety', () => {
  it('passes existing progress through unchanged when activities gain teaching fields', () => {
    const blueprint = {
      stages: [],
      activities: [
        {
          id: 'guided',
          type: 'guided_practice',
          prompt: 'Describe the inspection evidence.',
          feedback: 'Review the record.',
          objectiveIds: [],
          // New optional teaching fields added by this change:
          steps: ['Open the record', 'Compare the totals'],
          workedExample: 'For example, a $750 invoice is recorded once…',
        },
      ],
      mistakes: [],
      assessment: { questions: [], reassessment: [], passingScore: 80 },
    };
    const progress = {
      completed: true,
      position: 42,
      activities: { guided: { answer: 'Existing authored response.', submittedAt: '2026-12-19T00:00:00Z' } },
    };
    const projected = publicBlueprint(blueprint as any) as any;
    expect(projected.activities[0].steps).toEqual(['Open the record', 'Compare the totals']);
    const passed = publicStagedProgress(progress as any) as any;
    expect(passed.completed).toBe(true);
    expect(passed.position).toBe(42);
    expect(passed.activities).toEqual(progress.activities);
  });
});
