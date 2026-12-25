// @vitest-environment node
import { describe, expect, it } from 'vitest';

import {
  renderInvictaSiteStatusText,
  type InvictaSiteStatusFacts,
} from '@/lib/invicta/voice-status';
import {
  createVoiceNarrationState,
  narrationForProgress,
  type VoiceProgressSnapshot,
} from '@/lib/invicta/voice-narration';

/**
 * Invicta VOICE proofs (Dec 25, 2026) — Elizabeth's direction: customers
 * can code by talking, the voice talks back, and "what's going on with
 * my site" is answered from real state. These tests pin the two pure
 * layers whose words a customer actually hears:
 *   1. The spoken site-status rendering (lib/invicta/voice-status.ts):
 *      every sentence must come from the facts the records carry —
 *      a missing connection is named, a preview is claimed only when
 *      the run record has one, and no job is invented.
 *   2. The milestone narration tracker (lib/invicta/voice-narration.ts):
 *      utterances exist only when a recorded step or run status
 *      actually changed between live-feed polls.
 */

const baseFacts: InvictaSiteStatusFacts = {
  accessStatus: 'trial',
  creditBalance: 25,
  workspace: {
    status: 'ready',
    ready: true,
    githubConnected: true,
    githubRepoFullName: 'jane/site',
    supabaseConnected: true,
    supabaseProjectName: 'site-prod',
  },
  jobCount: 0,
  activeJob: null,
  latestJob: null,
};

describe('renderInvictaSiteStatusText', () => {
  it('ready workspace, no jobs yet: names repo, project, and trial credits', () => {
    const text = renderInvictaSiteStatusText(baseFacts);
    expect(text).toContain('Your workspace is connected and ready.');
    expect(text).toContain('jane/site');
    expect(text).toContain('site-prod');
    expect(text).toContain("You haven't run a job yet.");
    expect(text).toContain('You have 25 credits on your free trial.');
  });

  it('names exactly which connection is missing — never a generic "not ready"', () => {
    const text = renderInvictaSiteStatusText({
      ...baseFacts,
      workspace: {
        status: 'pending_connection',
        ready: false,
        githubConnected: true,
        githubRepoFullName: null,
        supabaseConnected: false,
        supabaseProjectName: null,
      },
    });
    expect(text).toContain('your Supabase project is not connected yet');
    expect(text).not.toContain('GitHub repository is not connected');
  });

  it('no workspace row at all: says so plainly', () => {
    const text = renderInvictaSiteStatusText({ ...baseFacts, workspace: null });
    expect(text).toContain('Your workspace has not been created yet');
  });

  it('running job: speaks the current step from the record', () => {
    const text = renderInvictaSiteStatusText({
      ...baseFacts,
      jobCount: 1,
      activeJob: {
        goal: 'Build a landing page',
        currentStepName: 'Write the page',
        currentStepIndex: 2,
        stepTotal: 4,
      },
      latestJob: {
        goal: 'Build a landing page',
        status: 'running',
        stepsCompleted: 1,
        stepsTotal: 4,
        previewUrl: null,
        lastEventMessage: null,
      },
    });
    expect(text).toContain('A job is running right now: "Build a landing page".');
    expect(text).toContain('step 2 of 4: Write the page');
  });

  it('completed job claims a live preview only when the record has one', () => {
    const withPreview = renderInvictaSiteStatusText({
      ...baseFacts,
      jobCount: 1,
      latestJob: {
        goal: 'Fix the checkout button',
        status: 'completed',
        stepsCompleted: 3,
        stepsTotal: 3,
        previewUrl: 'https://preview.example/x',
        lastEventMessage: null,
      },
    });
    expect(withPreview).toContain('is finished — 3 of 3 steps completed.');
    expect(withPreview).toContain('Its preview is live');

    const withoutPreview = renderInvictaSiteStatusText({
      ...baseFacts,
      jobCount: 1,
      latestJob: {
        goal: 'Fix the checkout button',
        status: 'completed',
        stepsCompleted: 3,
        stepsTotal: 3,
        previewUrl: null,
        lastEventMessage: null,
      },
    });
    expect(withoutPreview).not.toContain('preview is live');
  });

  it('failed job: speaks the last recorded event, invents nothing', () => {
    const text = renderInvictaSiteStatusText({
      ...baseFacts,
      jobCount: 1,
      latestJob: {
        goal: 'Rebuild the menu page',
        status: 'failed',
        stepsCompleted: 1,
        stepsTotal: 4,
        previewUrl: null,
        lastEventMessage: 'Step failed: repository write was rejected.',
      },
    });
    expect(text).toContain('stopped before finishing — 1 of 4 steps completed.');
    expect(text).toContain('The last thing recorded was: Step failed: repository write was rejected.');
  });
});

function snapshot(overrides: Partial<VoiceProgressSnapshot> = {}): VoiceProgressSnapshot {
  return {
    runId: 'run-1',
    status: 'running',
    terminal: false,
    previewUrl: null,
    steps: [
      { id: 's1', ordinal: 0, name: 'Plan the work', status: 'running' },
      { id: 's2', ordinal: 1, name: 'Write the code', status: 'pending' },
    ],
    ...overrides,
  };
}

describe('narrationForProgress', () => {
  it('first snapshot is a silent baseline while the job runs', () => {
    const { utterances } = narrationForProgress(createVoiceNarrationState(), snapshot());
    expect(utterances).toEqual([]);
  });

  it('a step settling earns exactly one milestone line', () => {
    const first = narrationForProgress(createVoiceNarrationState(), snapshot());
    const second = narrationForProgress(
      first.state,
      snapshot({
        steps: [
          { id: 's1', ordinal: 0, name: 'Plan the work', status: 'verified' },
          { id: 's2', ordinal: 1, name: 'Write the code', status: 'running' },
        ],
      }),
    );
    expect(second.utterances).toEqual(['Step 1 of 2 is done: Plan the work.']);
  });

  it('the same snapshot twice narrates nothing the second time', () => {
    const settled = snapshot({
      steps: [
        { id: 's1', ordinal: 0, name: 'Plan the work', status: 'verified' },
        { id: 's2', ordinal: 1, name: 'Write the code', status: 'running' },
      ],
    });
    const first = narrationForProgress(createVoiceNarrationState(), snapshot());
    const second = narrationForProgress(first.state, settled);
    const third = narrationForProgress(second.state, settled);
    expect(third.utterances).toEqual([]);
  });

  it('completion speaks once, with the step count and the preview when present', () => {
    const running = narrationForProgress(createVoiceNarrationState(), snapshot());
    const done = narrationForProgress(
      running.state,
      snapshot({
        status: 'completed',
        terminal: true,
        previewUrl: 'https://preview.example/x',
        steps: [
          { id: 's1', ordinal: 0, name: 'Plan the work', status: 'verified' },
          { id: 's2', ordinal: 1, name: 'Write the code', status: 'verified' },
        ],
      }),
    );
    expect(done.utterances[done.utterances.length - 1]).toContain(
      'Your job is done — 2 of 2 steps completed.',
    );
    expect(done.utterances[done.utterances.length - 1]).toContain('preview is live');
    const again = narrationForProgress(
      done.state,
      snapshot({
        status: 'completed',
        terminal: true,
        previewUrl: 'https://preview.example/x',
        steps: [
          { id: 's1', ordinal: 0, name: 'Plan the work', status: 'verified' },
          { id: 's2', ordinal: 1, name: 'Write the code', status: 'verified' },
        ],
      }),
    );
    expect(again.utterances).toEqual([]);
  });

  it('a finished run opened later (replay) speaks one summary, not every step', () => {
    const { utterances } = narrationForProgress(
      createVoiceNarrationState(),
      snapshot({
        status: 'failed',
        terminal: true,
        steps: [
          { id: 's1', ordinal: 0, name: 'Plan the work', status: 'verified' },
          { id: 's2', ordinal: 1, name: 'Write the code', status: 'failed' },
        ],
      }),
    );
    expect(utterances).toHaveLength(1);
    expect(utterances[0]).toContain('Your job stopped before finishing');
  });

  it('switching to another run re-baselines silently', () => {
    const first = narrationForProgress(createVoiceNarrationState(), snapshot());
    const other = narrationForProgress(first.state, snapshot({ runId: 'run-2' }));
    expect(other.utterances).toEqual([]);
    expect(other.state.runId).toBe('run-2');
  });
});
