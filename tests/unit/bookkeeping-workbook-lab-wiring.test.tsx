import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import DigitalWorkbook from '@/components/lms/DigitalWorkbook';
import {
  BOOKKEEPING_COURSE_ID,
  BOOKKEEPING_WORKBOOK_SLUG,
} from '@/lib/lms/bookkeeping-workbook-contract';
import {
  BOOKKEEPING_MONTH_END_SIM_ID,
  BOOKKEEPING_MONTH_END_SIMULATION,
} from '@/lib/lms/simulations/bookkeeping-simulation';
import { getScenarioSimulation } from '@/lib/lms/simulations';
import { getSimulation } from '@/lib/simulations/registry';
import {
  SCENARIO_SIMULATOR_KEY,
  scenarioResponseCount,
  scoreScenarioAttempt,
} from '@/lib/lms/scenario-simulation';
import { bookkeepingWorkbook } from '../../scripts/curriculum/bookkeeping-workbook.mjs';

// The lab itself is covered by workbook-lesson-simulation.test.tsx; here it is
// replaced with a marker so the assertions pin the workbook-level wiring:
// which section mounts it, with which course/lesson, and under what data.
vi.mock('@/components/lms/WorkbookLessonSimulation', () => ({
  default: ({ courseId, lessonId }: { courseId: string; lessonId: string }) => (
    <div data-testid="workbook-lesson-lab" data-course-id={courseId} data-lesson-id={lessonId} />
  ),
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  sessionStorage.clear();
});

const CAPSTONE_LESSON_ID = 'capstone-lesson';

const definition = bookkeepingWorkbook() as {
  sections: Array<{
    section_number: number;
    competency_id: string;
    title: string;
    unit: string;
    prompts: string[];
  }>;
};

function sectionFixture(number: number, linked: boolean) {
  const authored = definition.sections.find((s) => s.section_number === number)!;
  return {
    id: `section-${number}`,
    workbook_id: 'book',
    section_number: number,
    title: authored.title,
    unit: authored.unit,
    pdf_page: number,
    prompts: authored.prompts,
    lesson_id: linked ? CAPSTONE_LESSON_ID : null,
    course_id: linked ? BOOKKEEPING_COURSE_ID : null,
  };
}

const workbook = {
  id: 'book',
  slug: BOOKKEEPING_WORKBOOK_SLUG,
  title: 'Elevate Bookkeeping — Exam Preparation and Applied Practice Workbook',
  program_id: 'program',
  cover_image: '/cover.svg',
};

function renderWorkbook(sections: ReturnType<typeof sectionFixture>[], slug = BOOKKEEPING_WORKBOOK_SLUG) {
  return render(
    <DigitalWorkbook
      workbook={{ ...workbook, slug }}
      sections={sections}
      responses={[]}
      accountId="learner"
      readOnly={false}
      showTimeclock={false}
    />,
  );
}

function openSection(number: number) {
  fireEvent.change(screen.getByLabelText('Choose a workbook section'), {
    target: { value: `section-${number}` },
  });
}

it('mounts the month-end lab in the capstone section once that section is lesson-linked', () => {
  renderWorkbook([sectionFixture(16, false), sectionFixture(17, true), sectionFixture(18, false)]);
  openSection(17);
  const lab = screen.getByTestId('workbook-lesson-lab');
  expect(lab).toHaveAttribute('data-course-id', BOOKKEEPING_COURSE_ID);
  expect(lab).toHaveAttribute('data-lesson-id', CAPSTONE_LESSON_ID);
});

it('does not mount the lab in any other bookkeeping section, linked or not', () => {
  renderWorkbook([sectionFixture(16, true), sectionFixture(17, true), sectionFixture(18, true)]);
  openSection(16);
  expect(screen.queryByTestId('workbook-lesson-lab')).toBeNull();
  openSection(18);
  expect(screen.queryByTestId('workbook-lesson-lab')).toBeNull();
});

it('cannot mount the lab in the capstone section while its lesson link is missing', () => {
  // This is the production activation dependency, pinned so it is never
  // mistaken for a code gate: without digital_workbook_sections.lesson_id
  // the section carries no course/lesson and the lab block stays out.
  renderWorkbook([sectionFixture(16, false), sectionFixture(17, false), sectionFixture(18, false)]);
  openSection(17);
  expect(screen.queryByTestId('workbook-lesson-lab')).toBeNull();
});

it('does not mount the bookkeeping lab for a different workbook slug', () => {
  renderWorkbook(
    [sectionFixture(17, true)],
    'prestige-elevation-cosmetology',
  );
  expect(screen.queryByTestId('workbook-lesson-lab')).toBeNull();
});

it('keeps the authored workbook definition aligned with the section-17 lab gate', () => {
  expect(definition.sections).toHaveLength(18);
  const capstone = definition.sections.find((s) => s.section_number === 17)!;
  expect(capstone.competency_id).toBe('icbp-capstone');
  const final = definition.sections.find((s) => s.section_number === 18)!;
  expect(final.competency_id).toBe('icbp-cumulative-final');
  for (const section of definition.sections) {
    expect(section.prompts).toHaveLength(3);
  }
});

it('registers the lab config the workbook component fetches, scoreable end to end', () => {
  expect(BOOKKEEPING_MONTH_END_SIMULATION.simulator).toBe(SCENARIO_SIMULATOR_KEY);
  expect(BOOKKEEPING_MONTH_END_SIMULATION.simId).toBe(BOOKKEEPING_MONTH_END_SIM_ID);
  expect(getScenarioSimulation(BOOKKEEPING_MONTH_END_SIM_ID)).toBe(BOOKKEEPING_MONTH_END_SIMULATION);
  expect(getSimulation(BOOKKEEPING_MONTH_END_SIM_ID)?.component).toBe('ScenarioSimulator');
  // 5 single-response steps + 5 inspection items on the file check.
  expect(scenarioResponseCount(BOOKKEEPING_MONTH_END_SIMULATION)).toBe(10);
  const perfect = scoreScenarioAttempt(
    BOOKKEEPING_MONTH_END_SIMULATION,
    // correct entries, the $7,600 adjusted bank balance, book-side service
    // charge, trial-balance limits, then the file check's defect pattern.
    [0, 0, 7600, 0, 0, 1, 1, 0, 0, 1],
    80,
  );
  expect(perfect?.score).toBe(100);
  expect(perfect?.completed).toBe(true);
  const missedReconciliation = scoreScenarioAttempt(
    BOOKKEEPING_MONTH_END_SIMULATION,
    [0, 0, 7400, 0, 0, 1, 1, 0, 0, 1],
    80,
  );
  expect(missedReconciliation?.score).toBeLessThan(100);
  expect(missedReconciliation?.weakObjectives).toContain('Bank reconciliation');
  const failing = scoreScenarioAttempt(
    BOOKKEEPING_MONTH_END_SIMULATION,
    [1, 0, 7400, 0, 0, 1, 1, 0, 0, 1],
    80,
  );
  expect(failing?.completed).toBe(false);
});
