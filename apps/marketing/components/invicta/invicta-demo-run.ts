import type { LiveEvent, LiveFeed, LiveStep, StepWork } from './InvictaLiveView';

/**
 * The recorded run replayed by the product-page demo (Dec 24, 2026).
 *
 * This is a REAL repair job from the documented production record —
 * QA defect D4: the 'Chapter equipment exploration' section of the
 * HVAC lesson page never appeared for learners, and the authenticated
 * live-lesson acceptance failed on all five engines in release run
 * 51658554127. The determination, the one-file fix (+7/−1), and the
 * verification battery are documented in
 * ~/workspace/hvac3d-fix-20261224/REPORT.md; the changed file's new
 * content below is the fix commit's actual added block
 * (commit 941022d4d3, fix/hvac-3d-chapter-region-20261224).
 *
 * Every step, observation, file, test result, and checker verdict in
 * this file is that record. The replay clock is normalized from the
 * documented sequence and compressed for playback — per-step
 * timestamps are the replay's clock, not measured wall-clock times,
 * and no speed claim is made anywhere in the demo.
 */

export const DEMO_GOAL =
  'The chapter equipment section on my HVAC lesson page never shows up for students — the lesson opens and it is just not there. Find out why and fix it.';

export const DEMO_RUN_DATE_LABEL = 'Recorded Dec 24, 2026';

/** Recorded-run length, in replay-clock seconds. */
export const DEMO_DURATION_SECONDS = 116;

const BASE_MS = Date.parse('2026-12-24T21:12:00.000Z');
const isoAt = (offsetSeconds: number) => new Date(BASE_MS + offsetSeconds * 1000).toISOString();

const emptyWork: StepWork = {
  taskId: null,
  tool: null,
  evaluationStatus: null,
  evaluationReasons: [],
  summary: null,
  files: [],
  outputExcerpt: null,
  observations: [],
  errorMessage: null,
};

type DemoStep = {
  id: string;
  ordinal: number;
  name: string;
  specialist: string;
  startAt: number;
  endAt: number;
  work: StepWork;
};

const DEMO_STEPS: DemoStep[] = [
  {
    id: 'step-1',
    ordinal: 0,
    name: 'Find the fault',
    specialist: 'PARIS',
    startAt: 2,
    endAt: 44,
    work: {
      ...emptyWork,
      taskId: 'task-diagnose',
      tool: 'studio.engineering.execute',
      summary:
        'Reproduced the failure and traced it to where the equipment section is mounted on the lesson page.',
      observations: [
        'Label drift ruled out — the section renders aria-label "Chapter equipment exploration", byte-identical to the name the acceptance spec looks for.',
        'Missing content ruled out — the recorded lesson page shows the full lesson; only the equipment region is absent from it.',
        'Player fault ruled out — the scene component mounts and passes its contract tests; the chapter scene needs no asset fetch.',
        'Root cause: the section was composed inside the LearningWorkspace instructions panel, and the stylesheet hides that panel (display: none) whenever the video-first workspace opens in preview view — so the region never appeared on load.',
      ],
    },
  },
  {
    id: 'step-2',
    ordinal: 1,
    name: 'Fix the lesson page',
    specialist: 'PARIS',
    startAt: 46,
    endAt: 82,
    work: {
      ...emptyWork,
      taskId: 'task-fix',
      tool: 'studio.engineering.execute',
      evaluationStatus: 'PASS',
      evaluationReasons: [
        'One file changed (+7/−1); the component, its course/chapter gating, and the workspace two-panel contract are unchanged.',
      ],
      summary:
        'Moved the equipment section out of the hidden panel: it is now mounted as a direct child of the lesson column, immediately after the workspace, so it stays visible in every view.',
      files: [
        {
          path: 'apps/lms/app/lms/courses/[courseId]/lessons/[lessonId]/page.tsx',
          content:
            '          {/* Chapter equipment exploration is a lesson-level activity, not a\n' +
            '              workbook-panel fragment: it must stay mounted and visible in\n' +
            '              every LearningWorkspace view. Inside the instructions fragment\n' +
            '              it was display:none whenever the video-first workspace opened\n' +
            '              in the preview view, so learners (and the live-lesson\n' +
            '              acceptance) never saw the chapter\u2019s hands-on 3D exploration. */}\n' +
            '          <HvacChapterEquipmentScenes key={`equipment-${lesson.id}`} courseId={course.id} lessonId={lesson.id} />',
          contentTruncated: false,
        },
      ],
    },
  },
  {
    id: 'step-3',
    ordinal: 2,
    name: 'Run the checks',
    specialist: 'ZORA',
    startAt: 84,
    endAt: 114,
    work: {
      ...emptyWork,
      taskId: 'task-verify',
      tool: 'studio.engineering.execute',
      evaluationStatus: 'PASS',
      evaluationReasons: [
        'Equipment region visible on load in preview view at desktop and phone widths.',
        'All suites pass and the LMS typecheck is clean.',
      ],
      summary: 'Ran the playback harness and the lesson suites against the fixed page.',
      outputExcerpt:
        'Playback harness (real components, real WebGL):\n' +
        '  before the fix — region NOT visible at 1440px or 390px (defect reproduced)\n' +
        '  after the fix — region visible on load at 1440px and 390px\n' +
        '  part selection — clicked the filter part \u2192 "Selected part: Air filter"\n' +
        '  page errors — 0\n' +
        'Suites: scene adapter + learning workspace 14/14 \u00B7 scene links + fullscreen scroll 9/9 \u00B7 HVAC player node suites 4/4\n' +
        'typecheck:lms — 0 diagnostics',
    },
  },
];

type DemoEvent = {
  id: number;
  stepId: string | null;
  type: string;
  message: string;
  at: number;
};

const DEMO_EVENTS: DemoEvent[] = [
  {
    id: 1,
    stepId: null,
    type: 'invicta.job.submitted',
    message: 'Repair job submitted — the chapter equipment section never shows on the HVAC lesson page',
    at: 0,
  },
  { id: 2, stepId: 'step-1', type: 'step.started', message: 'Find the fault started', at: 2 },
  {
    id: 3,
    stepId: 'step-1',
    type: 'step.completed',
    message:
      'Find the fault completed — the section was mounted inside the panel the page hides in preview view',
    at: 44,
  },
  { id: 4, stepId: 'step-2', type: 'step.started', message: 'Fix the lesson page started', at: 46 },
  {
    id: 5,
    stepId: 'step-2',
    type: 'step.completed',
    message: 'Fix the lesson page completed — section moved out of the hidden panel; one file changed (+7/\u22121)',
    at: 82,
  },
  { id: 6, stepId: 'step-3', type: 'step.started', message: 'Run the checks started', at: 84 },
  {
    id: 7,
    stepId: 'step-3',
    type: 'step.completed',
    message:
      'Run the checks completed — playback passes at desktop and phone widths; suites 14/14, 9/9, 4/4; typecheck clean',
    at: 114,
  },
];

/** Status-trail entries for the direction panel, keyed to the replay clock. */
export const DEMO_TRAIL: Array<{ at: number; label: string }> = [
  { at: 0, label: 'Job submitted — recorded in the run ledger' },
  { at: 2, label: 'PARIS picked up the job' },
  { at: 84, label: 'ZORA is running the checks' },
  { at: 114, label: 'Done — the result shipped in the same job' },
];

/**
 * The feed snapshot at a point in the replay, in the exact shape the
 * live view renders for a live job: a step reveals its work only when
 * it settles, events appear as their moment passes — the same
 * semantics as the real feed, driven by the replay clock.
 */
export function demoFeedAt(elapsedSeconds: number): LiveFeed {
  const steps: LiveStep[] = DEMO_STEPS.map((step) => {
    if (elapsedSeconds < step.startAt) {
      return {
        id: step.id,
        ordinal: step.ordinal,
        name: step.name,
        specialist: step.specialist,
        tool_name: null,
        status: 'pending',
        attempts: 0,
        started_at: null,
        completed_at: null,
        work: emptyWork,
      };
    }
    if (elapsedSeconds < step.endAt) {
      return {
        id: step.id,
        ordinal: step.ordinal,
        name: step.name,
        specialist: step.specialist,
        tool_name: null,
        status: 'running',
        attempts: 1,
        started_at: isoAt(step.startAt),
        completed_at: null,
        work: emptyWork,
      };
    }
    return {
      id: step.id,
      ordinal: step.ordinal,
      name: step.name,
      specialist: step.specialist,
      tool_name: null,
      status: 'verified',
      attempts: 1,
      started_at: isoAt(step.startAt),
      completed_at: isoAt(step.endAt),
      work: step.work,
    };
  });

  const events: LiveEvent[] = DEMO_EVENTS.filter((event) => event.at <= elapsedSeconds).map(
    (event) => ({
      id: event.id,
      step_id: event.stepId,
      event_type: event.type,
      level: 'info',
      message: event.message,
      created_at: isoAt(event.at),
    }),
  );

  const finished = elapsedSeconds >= DEMO_DURATION_SECONDS;
  return {
    run: {
      id: 'recorded-run-2026-12-24-hvac-equipment',
      status: finished ? 'completed' : 'executing',
      preview_url: null,
    },
    kind: 'studio',
    terminal: finished,
    cursor: events.length > 0 ? events[events.length - 1].id : 0,
    steps,
    events,
    // The recorded run is a codebase repair: it delivers no page,
    // so the live view's preview pane carries its plain statement
    // and the build record carries the demonstration.
    preview: { state: 'none', url: null },
    browser: null,
    browserLogs: [],
    browserFrames: [],
  };
}
