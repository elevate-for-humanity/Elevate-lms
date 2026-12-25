/**
 * Invicta voice narration — milestone utterances for a job's progress
 * (Dec 25, 2026).
 *
 * Pure transition logic over the SAME progress snapshots the live view
 * renders (the run's steps and status, straight from the run's own
 * records — see lib/invicta/live-feed.ts). The voice narrates only
 * meaningful milestones: a step finishing, a step hitting a problem,
 * and the job settling. It never invents progress: an utterance exists
 * only because a recorded step or run status changed.
 *
 * The tracker is fed one snapshot per live-feed poll. The first
 * snapshot for a run is the baseline (work already settled before the
 * customer opened the view is not re-narrated) — except a run that is
 * already finished when first seen, which earns one summary line so a
 * replay opened with voice on still speaks its outcome.
 */

export type VoiceProgressStep = {
  id: string;
  ordinal: number;
  name: string;
  status: string;
};

export type VoiceProgressSnapshot = {
  runId: string;
  status: string;
  terminal: boolean;
  previewUrl: string | null;
  steps: VoiceProgressStep[];
};

export type VoiceNarrationState = {
  runId: string | null;
  stepStatuses: Record<string, string>;
  runStatus: string | null;
  terminalSpoken: boolean;
};

export function createVoiceNarrationState(): VoiceNarrationState {
  return { runId: null, stepStatuses: {}, runStatus: null, terminalSpoken: false };
}

const SETTLED_STEP_STATUSES = new Set(['verified', 'skipped']);

function completedSteps(steps: VoiceProgressStep[]): number {
  return steps.filter((step) => SETTLED_STEP_STATUSES.has(step.status)).length;
}

function terminalSummary(snapshot: VoiceProgressSnapshot): string {
  const done = completedSteps(snapshot.steps);
  const total = snapshot.steps.length;
  if (snapshot.status === 'completed') {
    const base = `Your job is done — ${done} of ${total} steps completed.`;
    return snapshot.previewUrl ? `${base} The preview is live, linked on your screen.` : base;
  }
  if (snapshot.status === 'failed') {
    return `Your job stopped before finishing — ${done} of ${total} steps completed. The run ledger on your screen has the reason.`;
  }
  return `That job was canceled — ${done} of ${total} steps had completed.`;
}

export function narrationForProgress(
  state: VoiceNarrationState,
  snapshot: VoiceProgressSnapshot,
): { state: VoiceNarrationState; utterances: string[] } {
  // A different run (or the first snapshot ever): re-baseline. Only an
  // already-finished run speaks — its outcome summary, once.
  if (state.runId !== snapshot.runId) {
    const next: VoiceNarrationState = {
      runId: snapshot.runId,
      stepStatuses: Object.fromEntries(snapshot.steps.map((step) => [step.id, step.status])),
      runStatus: snapshot.status,
      terminalSpoken: snapshot.terminal,
    };
    return { state: next, utterances: snapshot.terminal ? [terminalSummary(snapshot)] : [] };
  }

  const utterances: string[] = [];
  const finished: VoiceProgressStep[] = [];
  for (const step of snapshot.steps) {
    const before = state.stepStatuses[step.id];
    if (before === undefined || before === step.status) continue;
    if (SETTLED_STEP_STATUSES.has(step.status) && !SETTLED_STEP_STATUSES.has(before)) {
      finished.push(step);
    } else if (step.status === 'failed' && before !== 'failed') {
      utterances.push(`Step ${step.ordinal + 1}, ${step.name}, hit a problem. The ledger has the detail.`);
    }
  }
  if (finished.length === 1) {
    utterances.unshift(
      `Step ${finished[0].ordinal + 1} of ${snapshot.steps.length} is done: ${finished[0].name}.`,
    );
  } else if (finished.length > 1) {
    utterances.unshift(
      `${finished.length} steps just finished. ${completedSteps(snapshot.steps)} of ${snapshot.steps.length} are complete.`,
    );
  }

  let terminalSpoken = state.terminalSpoken;
  if (snapshot.terminal && !state.terminalSpoken && state.runStatus !== snapshot.status) {
    utterances.push(terminalSummary(snapshot));
    terminalSpoken = true;
  } else if (snapshot.terminal) {
    terminalSpoken = true;
  }

  return {
    state: {
      runId: snapshot.runId,
      stepStatuses: Object.fromEntries(snapshot.steps.map((step) => [step.id, step.status])),
      runStatus: snapshot.status,
      terminalSpoken,
    },
    utterances,
  };
}
