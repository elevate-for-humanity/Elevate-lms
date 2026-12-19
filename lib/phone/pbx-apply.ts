import 'server-only';
import { createHash } from 'node:crypto';
import { getGitHubTokenCandidates } from '@/lib/devstudio/github-token';

/**
 * PBX apply pipeline (shell audit P1/P4).
 *
 * A dashboard save is not "applied" until the PBX itself confirms it. Every
 * save that changes live phone behavior (settings, menu, destinations,
 * voicemail greetings) records a phone_config_apply_jobs row and dispatches
 * the reviewed applier workflows, which run on the PBX VM, refuse active
 * calls, roll back on failure, and write the terminal state back to the job
 * row and phone_systems.applied_*. The UI shows saved-vs-applied from that
 * record; a dispatch failure is surfaced, never dressed up as success.
 */
export const PBX_APPLY_WORKFLOWS = {
  settings: 'repair-paris-saved-settings.yml',
  voicemail_greeting: 'apply-voicemail-greetings.yml',
} as const;

export type PbxApplyKind = 'settings' | 'menu' | 'destination' | 'voicemail_greeting';

const REPOSITORY = 'elevate-for-humanity/Elevate-lms';

/** Which applier workflows a save kind needs. Menu/destination ride settings. */
export function workflowsForKind(kind: PbxApplyKind): string[] {
  return kind === 'voicemail_greeting'
    ? [PBX_APPLY_WORKFLOWS.voicemail_greeting]
    : [PBX_APPLY_WORKFLOWS.settings];
}

/** Stable revision fingerprint of the saved configuration being applied. */
export function configRevision(snapshot: Record<string, unknown>): string {
  const canonical = JSON.stringify(snapshot, Object.keys(snapshot).sort());
  return createHash('sha256').update(canonical).digest('hex').slice(0, 16);
}

export type PbxApplyResult = {
  jobId: string | null;
  status: 'dispatched' | 'failed';
  workflows: string[];
  message: string;
};

async function dispatchWorkflow(
  workflow: string,
  request: typeof fetch,
  tokens: string[],
): Promise<boolean> {
  for (const token of tokens) {
    const response = await request(
      `https://api.github.com/repos/${REPOSITORY}/actions/workflows/${workflow}/dispatches`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ ref: 'main' }),
        cache: 'no-store',
        signal: AbortSignal.timeout(15000),
      },
    );
    if (response.status === 204) return true;
    if (![401, 403].includes(response.status)) return false;
  }
  return false;
}

/**
 * Record + dispatch one apply job. Never throws: the save already landed in
 * the database, so a dispatch failure is recorded on the job/system rows and
 * returned for the UI to show as "saved, not yet applied".
 */
export async function enqueuePbxApply(
  db: any,
  input: {
    phoneSystemId: string;
    kind: PbxApplyKind;
    requestedBy?: string | null;
    snapshot?: Record<string, unknown>;
  },
  dependencies: { request?: typeof fetch; tokens?: () => Promise<string[]> } = {},
): Promise<PbxApplyResult> {
  const workflows = workflowsForKind(input.kind);
  const revision = input.snapshot ? configRevision(input.snapshot) : null;
  const { data: job, error: jobError } = await db
    .from('phone_config_apply_jobs')
    .insert({
      phone_system_id: input.phoneSystemId,
      kind: input.kind,
      status: 'pending',
      workflows,
      revision,
      requested_by: input.requestedBy ?? null,
    })
    .select('id')
    .single();
  if (jobError || !job?.id) {
    return {
      jobId: null,
      status: 'failed',
      workflows,
      message:
        'Saved, but the PBX apply job could not be recorded (the database update for phone apply tracking may not be applied yet). Live phone configuration is unchanged.',
    };
  }
  await db
    .from('phone_systems')
    .update({ apply_status: 'pending', apply_error: null })
    .eq('id', input.phoneSystemId);

  let dispatched = false;
  try {
    const tokens = await (dependencies.tokens ?? getGitHubTokenCandidates)();
    if (tokens.length) {
      const results = await Promise.all(
        workflows.map((workflow) =>
          dispatchWorkflow(workflow, dependencies.request ?? fetch, tokens),
        ),
      );
      dispatched = results.every(Boolean);
    }
  } catch {
    dispatched = false;
  }

  const now = new Date().toISOString();
  if (dispatched) {
    await db
      .from('phone_config_apply_jobs')
      .update({ status: 'dispatched', dispatched_at: now, updated_at: now })
      .eq('id', job.id);
    await db
      .from('phone_systems')
      .update({ apply_status: 'dispatched' })
      .eq('id', input.phoneSystemId);
    return {
      jobId: job.id,
      status: 'dispatched',
      workflows,
      message:
        'Saved and sent to the phone system to apply. This page shows “Applied” once the PBX confirms; until then the previous live configuration is still answering calls.',
    };
  }
  const error = 'PBX apply dispatch was refused or no dispatch credential is configured.';
  await db
    .from('phone_config_apply_jobs')
    .update({ status: 'failed', error, finished_at: now, updated_at: now })
    .eq('id', job.id);
  await db
    .from('phone_systems')
    .update({ apply_status: 'failed', apply_error: error })
    .eq('id', input.phoneSystemId);
  return {
    jobId: job.id,
    status: 'failed',
    workflows,
    message:
      'Saved to the database, but the phone system could not be told to apply it. Live greetings, hours, routing and voicemail are unchanged — retry the save or check the apply status below.',
  };
}
