/**
 * Studio work evidence — shaping the REAL records a studio run leaves
 * behind into the form a live "watch the work" view renders.
 *
 * The durable records are:
 *   - studio_run_steps.output — the envelope the step drain settles
 *     from the bound ai_task: { task_id, tool, result, evaluation },
 *     where `result` is the task's own tool evidence (see
 *     lib/devstudio/studio-step-drain.ts settleStepFromTask).
 *   - ai_tasks.result_json for browser.execute tasks — the browser
 *     agent persists one checkpoint per turn: `steps` (turn, summary,
 *     url, action count, duration) and `history` (the exact action
 *     records per turn) — see
 *     apps/admin/app/api/admin/dev-studio/browser/agent/route.ts.
 *
 * This module only reshapes those records, with hard bounds so a view
 * never renders an unbounded payload. It invents nothing: a field that
 * is not in the record stays null/empty here.
 */

export type StepWorkFile = {
  path: string;
  /** Full new content when the record carries it (own-engine shape). */
  content: string | null;
  contentTruncated: boolean;
};

export type StepWorkEvidence = {
  taskId: string | null;
  tool: string | null;
  evaluationStatus: string | null;
  evaluationReasons: string[];
  summary: string | null;
  files: StepWorkFile[];
  outputExcerpt: string | null;
  observations: string[];
  errorMessage: string | null;
};

export type BrowserActionView = { type: string; ref: string | null };

export type BrowserTurnView = {
  turn: number;
  summary: string;
  url: string;
  actions: BrowserActionView[];
  /** Null when the record only counted the actions (no history row). */
  actionCount: number | null;
  durationMs: number | null;
};

export type BrowserNarration = {
  taskId: string;
  taskStatus: string;
  phase:
    | 'running'
    | 'awaiting_authentication'
    | 'awaiting_interaction'
    | 'completed'
    | 'failed'
    | 'other';
  /** Why the agent paused (authentication / interaction), when it did. */
  reason: string | null;
  /** The page the browser is on, from the newest recorded checkpoint. */
  currentUrl: string | null;
  /** Final summary once the browser task completes. */
  output: string | null;
  turns: BrowserTurnView[];
};

const MAX_FILES = 50;
const MAX_CONTENT_FILES = 4;
const MAX_FILE_CONTENT_CHARS = 20_000;
const MAX_EVENT_CONTENT_FILES = 3;
const MAX_EVENT_FILE_CONTENT_CHARS = 8_000;
const MAX_OUTPUT_EXCERPT_CHARS = 4_000;
const MAX_SUMMARY_CHARS = 2_000;
const MAX_OBSERVATIONS = 6;
const MAX_OBSERVATION_CHARS = 500;

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function asString(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function bound(value: string, max: number): string {
  return value.length > max ? `${value.slice(0, max)}…` : value;
}

/**
 * Step outputs reach the DB through the plan checkpoint, so the same
 * logical output can arrive as an object, as a JSON string (the drain
 * stringifies plan step output), or wrapped as { legacy_output }.
 * Normalize all three to the envelope record — or null when there is
 * no structured output at all.
 */
function normalizeEnvelope(output: unknown): Record<string, unknown> | null {
  if (typeof output === 'string') {
    const trimmed = output.trim();
    if (!trimmed) return null;
    try {
      const parsed: unknown = JSON.parse(trimmed);
      return asRecord(parsed);
    } catch {
      return { result: trimmed };
    }
  }
  const record = asRecord(output);
  if (!record) return null;
  if (typeof record.legacy_output === 'string') {
    return normalizeEnvelope(record.legacy_output) ?? record;
  }
  return record;
}

function extractFiles(
  result: Record<string, unknown>,
  contentLimit: number,
  maxContentFiles: number,
): StepWorkFile[] {
  const files: StepWorkFile[] = [];
  // PARIS engineering shape: changed_files is a list of paths; the
  // route result carries no per-file content.
  const changedFiles = result.changed_files;
  if (Array.isArray(changedFiles)) {
    for (const entry of changedFiles) {
      if (typeof entry === 'string' && entry) {
        files.push({ path: entry, content: null, contentTruncated: false });
      }
      if (files.length >= MAX_FILES) return files;
    }
  }
  // Own-engine shape: files carry the full new content of each file.
  const engineFiles = result.files;
  if (Array.isArray(engineFiles)) {
    let contentFiles = 0;
    for (const entry of engineFiles) {
      const file = asRecord(entry);
      const path = file ? asString(file.path) : null;
      if (!path) continue;
      if (files.some((existing) => existing.path === path)) continue;
      const rawContent = file ? asString(file.content) : null;
      let content: string | null = null;
      let contentTruncated = false;
      if (rawContent !== null && contentFiles < maxContentFiles) {
        contentFiles += 1;
        contentTruncated = rawContent.length > contentLimit;
        content = contentTruncated ? rawContent.slice(0, contentLimit) : rawContent;
      }
      files.push({ path, content, contentTruncated });
      if (files.length >= MAX_FILES) break;
    }
  }
  return files;
}

export function extractStepWorkEvidence(
  output: unknown,
  error?: unknown,
  options?: { forEvent?: boolean },
): StepWorkEvidence {
  const envelope = normalizeEnvelope(output);
  const resultRecord = envelope ? asRecord(envelope.result) : null;
  // Some tools settle with the result fields at the envelope top level
  // rather than nested under `result`.
  const result: Record<string, unknown> = resultRecord ?? envelope ?? {};

  const evaluation = envelope ? asRecord(envelope.evaluation) : null;
  const reasons = Array.isArray(evaluation?.reasons)
    ? evaluation.reasons.filter((r): r is string => typeof r === 'string').slice(0, 6)
    : [];

  const outputText =
    asString(result.output) ??
    (typeof envelope?.result === 'string' ? envelope.result : null);

  const observations = Array.isArray(result.observations)
    ? result.observations
        .filter((o): o is string => typeof o === 'string')
        .slice(-MAX_OBSERVATIONS)
        .map((o) => bound(o, MAX_OBSERVATION_CHARS))
    : [];

  const errorRecord = asRecord(error);
  const errorMessage =
    asString(errorRecord?.message) ?? (typeof error === 'string' ? error : null);

  return {
    taskId: envelope ? asString(envelope.task_id) : null,
    tool: envelope ? asString(envelope.tool) : null,
    evaluationStatus: evaluation ? asString(evaluation.status) : null,
    evaluationReasons: reasons,
    summary: asString(result.summary)
      ? bound(asString(result.summary) as string, MAX_SUMMARY_CHARS)
      : null,
    files: extractFiles(
      result,
      options?.forEvent ? MAX_EVENT_FILE_CONTENT_CHARS : MAX_FILE_CONTENT_CHARS,
      options?.forEvent ? MAX_EVENT_CONTENT_FILES : MAX_CONTENT_FILES,
    ),
    outputExcerpt: outputText ? bound(outputText, MAX_OUTPUT_EXCERPT_CHARS) : null,
    observations,
    errorMessage: errorMessage ? bound(errorMessage, MAX_SUMMARY_CHARS) : null,
  };
}

export type StepWorkEvent = {
  eventType: string;
  level: 'info' | 'warning' | 'error';
  message: string;
  payload: Record<string, unknown>;
};

/**
 * The run-ledger event the step drain appends when a step settles, so
 * the work a step did (files, summary, verdict) is part of the run's
 * event stream — not only inside the step's output column. Payload is
 * the event-bounded evidence extraction.
 */
export function stepWorkEventForOutcome(input: {
  outcome: 'verified' | 'failed' | 'awaiting_approval';
  stepTitle: string;
  stepOutput: unknown;
  stepError?: unknown;
  failureMessage?: string | null;
}): StepWorkEvent {
  const evidence = extractStepWorkEvidence(input.stepOutput, input.stepError, {
    forEvent: true,
  });
  const payload: Record<string, unknown> = {
    task_id: evidence.taskId,
    tool: evidence.tool,
    evaluation: evidence.evaluationStatus,
    summary: evidence.summary,
    files: evidence.files,
    output_excerpt: evidence.outputExcerpt,
    observations: evidence.observations,
  };
  if (input.outcome === 'verified') {
    return {
      eventType: 'step.completed',
      level: 'info',
      message: evidence.summary
        ? `${input.stepTitle} completed — ${bound(evidence.summary, 300)}`
        : `${input.stepTitle} completed`,
      payload,
    };
  }
  if (input.outcome === 'awaiting_approval') {
    return {
      eventType: 'step.awaiting_approval',
      level: 'warning',
      message: `${input.stepTitle} is waiting for human approval`,
      payload,
    };
  }
  const failure = input.failureMessage ?? evidence.errorMessage;
  return {
    eventType: 'step.failed',
    level: 'error',
    message: failure
      ? `${input.stepTitle} failed — ${bound(failure, 300)}`
      : `${input.stepTitle} failed`,
    payload: { ...payload, reasons: evidence.evaluationReasons },
  };
}

/**
 * Shape a browser.execute ai_task row into the narrated turn stream
 * the customer watches. Turns come from the agent's own persisted
 * checkpoints: result_json.steps (turn, summary, url, counts) zipped
 * with result_json.history (the exact action records for that turn).
 */
export function shapeBrowserNarration(
  task: Record<string, unknown> | null | undefined,
): BrowserNarration | null {
  if (!task) return null;
  const taskId = asString(task.id);
  if (!taskId) return null;
  const resultJson = asRecord(task.result_json);
  const toolOutput = asRecord(task.tool_output);
  const record = resultJson ?? toolOutput ?? {};
  const steps = Array.isArray(record.steps) ? record.steps : [];
  const history = Array.isArray(record.history) ? record.history : [];

  const turns: BrowserTurnView[] = steps.map((entry, index) => {
    const step = asRecord(entry) ?? {};
    const historyEntry = asRecord(history[index]);
    const rawActions = Array.isArray(historyEntry?.actions) ? historyEntry.actions : [];
    const actions: BrowserActionView[] = rawActions
      .map((action) => asRecord(action))
      .filter((action): action is Record<string, unknown> => action !== null)
      .map((action) => ({
        type: asString(action.type) ?? 'action',
        ref: asString(action.ref),
      }));
    return {
      turn: typeof step.turn === 'number' ? step.turn : index + 1,
      summary: asString(step.summary) ?? '',
      url: asString(step.url) ?? asString(historyEntry?.url) ?? '',
      actions,
      actionCount: typeof step.actions === 'number' ? step.actions : null,
      durationMs: typeof step.durationMs === 'number' ? step.durationMs : null,
    };
  });

  const checkpoint = asRecord(record.checkpoint);
  const currentUrl =
    (turns.length > 0 ? turns[turns.length - 1].url : null) ??
    asString(checkpoint?.url) ??
    null;

  const recordStatus = asString(record.status);
  const taskStatus = asString(task.status) ?? '';
  let phase: BrowserNarration['phase'] = 'other';
  if (recordStatus === 'awaiting_authentication' || record.authenticationRequired === true) {
    phase = 'awaiting_authentication';
  } else if (recordStatus === 'awaiting_interaction' || record.interactionRequired === true) {
    phase = 'awaiting_interaction';
  } else if (taskStatus === 'completed') {
    phase = 'completed';
  } else if (taskStatus === 'failed' || taskStatus === 'cancelled') {
    phase = 'failed';
  } else if (taskStatus === 'running' || recordStatus === 'running' || recordStatus === 'continuing') {
    phase = 'running';
  }

  return {
    taskId,
    taskStatus,
    phase,
    reason: asString(record.reason),
    currentUrl: currentUrl || null,
    output: asString(record.output),
    turns,
  };
}
