/**
 * Chunked generation for generation-class jobs on the owned CPU model.
 *
 * The owned CPU worker (llama.cpp, calibrated ~27.5 prompt tokens/s and
 * ~6.8 completion tokens/s — see lib/ai/providers/elevate.ts) cannot
 * complete a whole-artifact request in one turn: the website generator's
 * single call needed ~554s of prefill + decode against a 270s provider
 * clamp, and died at the route deadline every time. The dispatch budget
 * (elevateDispatchBudget) now refuses those turns fast; this module is
 * how such jobs SUCCEED instead — by running as a sequence of passes,
 * each sized to fit the request window at the calibrated rates:
 *
 *   job -> chunk -> chunk -> ... -> assembly
 *
 * Every chunk is one ai.chat turn carrying the job's correlation id, so
 * paris_runtime_events shows the job as its real passes (one ai.chat row
 * per chunk attempt, plus workflow rows for the job start, the assembly
 * and the job outcome recorded here) — never one synthetic success row.
 *
 * The machinery is caller-agnostic: a caller supplies chunk specs with
 * natural seams (pages, sections, lessons). A chunk whose desired
 * completion cannot fit the window is split at its seam when the caller
 * provides a splitter; a chunk that still cannot fit even the minimum
 * useful completion fails fast with CHUNK_CANNOT_FIT instead of burning
 * a worker slot. A failed chunk retries ONLY itself — completed chunks
 * are never re-run — and a caller resuming a job can hand back the
 * contents of chunks already completed so they are not re-billed.
 */
import {
  ELEVATE_MIN_USEFUL_COMPLETION_TOKENS,
  elevateRequestTimeoutMs,
  elevateTimeFitCompletionTokens,
} from './providers/elevate';
import { recordParisObservation } from './runtime/supervision';
import type { ChatMessage } from './types';

export type ChunkTurnInput = {
  messages: ChatMessage[];
  maxTokens: number;
  correlationId: string;
  signal?: AbortSignal;
};

/** One model turn. Production wires aiChat; tests inject a fake. */
export type ChunkTurnRunner = (input: ChunkTurnInput) => Promise<{ content: string }>;

export type ChunkSpec = {
  /** Stable id, unique within the job. Used in the ledger correlation id. */
  id: string;
  messages: ChatMessage[];
  /** Completion tokens the caller wants for this chunk. */
  desiredMaxTokens: number;
  /** Smallest completion this chunk can usefully produce. Defaults to
   * ELEVATE_MIN_USEFUL_COMPLETION_TOKENS. */
  minMaxTokens?: number;
  /** Optional content check; a chunk whose content fails validation
   * counts as a failed attempt and retries like a failed turn. */
  validate?: (content: string) => boolean;
  /** Optional finer seam. When the chunk cannot fit its desired
   * completion, the splitter returns sub-chunks whose outcomes replace
   * this chunk's content (the caller's assembler merges them). Return
   * null (or an empty/single list) when no finer seam exists. */
  split?: () => ChunkSpec[] | null;
};

export type ChunkOutcome = {
  id: string;
  /** Raw turn content when the chunk ran as one turn. Absent when the
   * chunk was split — read `children` instead. */
  content?: string;
  children?: ChunkOutcome[];
  /** Turns actually executed for this chunk (0 when resumed). */
  attempts: number;
  /** True when the content came from the caller's completed-chunk map. */
  resumed: boolean;
  /** The completion allowance the (last) turn was dispatched with. */
  maxTokens?: number;
};

export type ChunkRunContext = {
  jobId: string;
  runTurn: ChunkTurnRunner;
  signal?: AbortSignal;
  /** Contents of chunks a previous run already completed, by chunk id.
   * Supplied chunks are skipped, never re-run or re-billed. */
  completedChunks?: ReadonlyMap<string, string>;
  /** Attempts per leaf chunk before the job fails. Default 2. */
  maxChunkAttempts?: number;
  /** Window the chunks are sized against. Defaults to the provider
   * window (elevateRequestTimeoutMs). */
  timeoutMs?: number;
  /** Runaway guard: maximum leaf chunks in one job. Default 64. */
  maxLeaves?: number;
  /** Async-job budget hook: consulted before each chunk starts. When
   * it returns true the job stops cleanly with CHUNK_PAUSED — every
   * finished chunk is already checkpointed through onChunkComplete,
   * so a later run resumes exactly where this one stopped. A turn in
   * flight is never interrupted by the pause. */
  shouldPause?: () => boolean;
  /** Checkpoint hook: fired with each leaf chunk's outcome the moment
   * its turn completes, so the caller can persist the content durably
   * before the next chunk starts. */
  onChunkComplete?: (outcome: ChunkOutcome) => void | Promise<void>;
};

export class ChunkedGenerationError extends Error {
  code: 'CHUNK_CANNOT_FIT' | 'CHUNK_FAILED' | 'CHUNK_LIMIT' | 'CHUNK_PAUSED';
  chunkId?: string;

  constructor(
    code: 'CHUNK_CANNOT_FIT' | 'CHUNK_FAILED' | 'CHUNK_LIMIT' | 'CHUNK_PAUSED',
    message: string,
    chunkId?: string,
  ) {
    super(message);
    this.name = 'ChunkedGenerationError';
    this.code = code;
    this.chunkId = chunkId;
  }
}

/** Prompt-token estimator. Mirrors the estimator elevate.ts budgets
 * against (ceil(chars / 3) + 12 per message) so chunk sizing and the
 * dispatch budget never disagree about a turn's size. */
export function estimateChunkPromptTokens(messages: ChatMessage[]): number {
  const characters = messages.reduce((total, message) => total + message.content.length, 0);
  return Math.ceil(characters / 3) + messages.length * 12;
}

/** Completion tokens that fit this prompt inside the window at the
 * calibrated owned-CPU rates — the same fit elevateDispatchBudget
 * applies to generation-class turns. */
export function chunkFitTokens(messages: ChatMessage[], timeoutMs?: number): number {
  return elevateTimeFitCompletionTokens({
    promptTokens: estimateChunkPromptTokens(messages),
    timeoutMs: timeoutMs ?? elevateRequestTimeoutMs(),
  });
}

function minUseful(spec: ChunkSpec): number {
  return spec.minMaxTokens ?? ELEVATE_MIN_USEFUL_COMPLETION_TOKENS;
}

type RunState = { leaves: number };

async function runLeaf(
  spec: ChunkSpec,
  ctx: ChunkRunContext,
  state: RunState,
  maxTokens: number,
): Promise<ChunkOutcome> {
  state.leaves += 1;
  const maxLeaves = ctx.maxLeaves ?? 64;
  if (state.leaves > maxLeaves) {
    // A caller with a durable checkpoint store (the async generation
    // job) resumes from persisted chunks, so hitting the per-run leaf
    // ceiling there is a budget pause, not a failure: the next advance
    // continues from the checkpoint. Without a checkpoint hook there is
    // nowhere durable to resume from, so the limit stays a hard error.
    if (ctx.onChunkComplete) {
      throw new ChunkedGenerationError(
        'CHUNK_PAUSED',
        `Chunked job ${ctx.jobId} paused at the ${maxLeaves}-chunk per-run limit before chunk "${spec.id}"; completed chunks are checkpointed and the job resumes from them`,
        spec.id,
      );
    }
    throw new ChunkedGenerationError(
      'CHUNK_LIMIT',
      `Chunked job ${ctx.jobId} exceeded the ${maxLeaves}-chunk limit at chunk "${spec.id}"`,
      spec.id,
    );
  }
  const maxAttempts = Math.max(1, ctx.maxChunkAttempts ?? 2);
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    if (attempt > 1 && ctx.shouldPause?.()) {
      throw new ChunkedGenerationError(
        'CHUNK_PAUSED',
        `Chunked job ${ctx.jobId} paused before retrying chunk "${spec.id}" at the caller's budget; completed chunks are checkpointed and the job resumes from them`,
        spec.id,
      );
    }
    if (ctx.signal?.aborted) {
      throw new ChunkedGenerationError(
        'CHUNK_FAILED',
        `Chunked job ${ctx.jobId} aborted before chunk "${spec.id}"`,
        spec.id,
      );
    }
    const correlationId =
      attempt === 1
        ? `${ctx.jobId}:chunk:${spec.id}`
        : `${ctx.jobId}:chunk:${spec.id}:retry${attempt - 1}`;
    try {
      const { content } = await ctx.runTurn({
        messages: spec.messages,
        maxTokens,
        correlationId,
        signal: ctx.signal,
      });
      if (spec.validate && !spec.validate(content)) {
        throw new Error(`Chunk "${spec.id}" returned content that failed validation — sample: ${content.slice(0, 240)}`);
      }
      const outcome: ChunkOutcome = { id: spec.id, content, attempts: attempt, resumed: false, maxTokens };
      await ctx.onChunkComplete?.(outcome);
      return outcome;
    } catch (error) {
      lastError = error;
      if (ctx.signal?.aborted) break;
    }
  }
  throw new ChunkedGenerationError(
    'CHUNK_FAILED',
    `Chunk "${spec.id}" of job ${ctx.jobId} failed after ${maxAttempts} attempt(s): ${
      lastError instanceof Error ? lastError.message : String(lastError)
    }`,
    spec.id,
  );
}

async function executeChunkInner(
  spec: ChunkSpec,
  ctx: ChunkRunContext,
  state: RunState,
  depth: number,
): Promise<ChunkOutcome> {
  const resumed = ctx.completedChunks?.get(spec.id);
  if (resumed !== undefined) {
    return { id: spec.id, content: resumed, attempts: 0, resumed: true };
  }
  if (ctx.shouldPause?.()) {
    throw new ChunkedGenerationError(
      'CHUNK_PAUSED',
      `Chunked job ${ctx.jobId} paused before chunk "${spec.id}" at the caller's budget; completed chunks are checkpointed and the job resumes from them`,
      spec.id,
    );
  }

  const fit = chunkFitTokens(spec.messages, ctx.timeoutMs);
  if (fit >= spec.desiredMaxTokens) {
    return runLeaf(spec, ctx, state, spec.desiredMaxTokens);
  }

  // The desired completion cannot fit this window. Prefer the caller's
  // finer seam over a clamped (likely truncated) completion.
  if (spec.split && depth < 4) {
    const subs = spec.split();
    if (subs && subs.length > 1) {
      const children: ChunkOutcome[] = [];
      for (const sub of subs) {
        children.push(await executeChunkInner(sub, ctx, state, depth + 1));
      }
      return { id: spec.id, children, attempts: 0, resumed: false };
    }
  }

  if (fit >= minUseful(spec)) {
    return runLeaf(spec, ctx, state, fit);
  }

  throw new ChunkedGenerationError(
    'CHUNK_CANNOT_FIT',
    `Chunk "${spec.id}" of job ${ctx.jobId} cannot fit the owned-CPU window: estimated prompt of ${estimateChunkPromptTokens(spec.messages)} tokens leaves room for ${fit} completion tokens (minimum useful ${minUseful(spec)}, desired ${spec.desiredMaxTokens}); shrink the chunk's prompt or split it at a finer seam`,
    spec.id,
  );
}

/**
 * Execute one chunk spec: size it against the dispatch budget, split it
 * at the caller's seam when it cannot fit, retry only itself on
 * failure, and skip it entirely when the caller supplies its completed
 * content. Split outcomes carry `children` instead of `content`.
 */
export async function executeChunk(
  spec: ChunkSpec,
  ctx: ChunkRunContext,
): Promise<ChunkOutcome> {
  return executeChunkInner(spec, ctx, { leaves: 0 }, 0);
}

/**
 * Record a job-level pass in paris_runtime_events (kind 'workflow').
 * The chunks themselves land as ai.chat rows under
 * `${jobId}:chunk:<chunkId>` correlation ids via aiChat; these rows are
 * the job -> chunks -> assembly spine the ledger is read by.
 */
export async function recordChunkedJobEvent(
  jobId: string,
  phase: 'started' | 'assembled' | 'completed' | 'failed' | 'paused',
  durationMs: number,
  error?: unknown,
): Promise<void> {
  await recordParisObservation({
    kind: 'workflow',
    operation: phase === 'assembled' ? 'ai.chunked_generation.assembly' : 'ai.chunked_generation',
    status: phase === 'started' || phase === 'paused' ? 'running' : phase === 'failed' ? 'failed' : 'completed',
    durationMs,
    correlationId: phase === 'assembled' ? `${jobId}:assembly` : jobId,
    ...(phase === 'failed' ? { error } : {}),
  });
}
