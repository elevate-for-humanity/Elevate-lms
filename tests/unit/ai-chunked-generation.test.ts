// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const observations: Record<string, unknown>[] = [];
vi.mock('@/lib/ai/runtime/supervision', () => ({
  recordParisObservation: vi.fn(async (event: Record<string, unknown>) => {
    observations.push(event);
  }),
}));

import {
  ChunkedGenerationError,
  chunkFitTokens,
  executeChunk,
  recordChunkedJobEvent,
  type ChunkSpec,
  type ChunkTurnInput,
} from '@/lib/ai/chunked-generation';

const messages = (chars: number) => [{ role: 'user' as const, content: 'x'.repeat(chars) }];

function recordingRunner(
  behavior: (input: ChunkTurnInput, callIndex: number) => string | Error,
) {
  const calls: ChunkTurnInput[] = [];
  const runTurn = async (input: ChunkTurnInput) => {
    calls.push(input);
    const result = behavior(input, calls.length - 1);
    if (result instanceof Error) throw result;
    return { content: result };
  };
  return { calls, runTurn };
}

describe('chunked generation helper', () => {
  beforeEach(() => {
    observations.length = 0;
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('dispatches a chunk that fits at its desired completion', async () => {
    const { calls, runTurn } = recordingRunner(() => 'done');
    const spec: ChunkSpec = { id: 'a', messages: messages(600), desiredMaxTokens: 500 };
    const outcome = await executeChunk(spec, { jobId: 'job1', runTurn, timeoutMs: 270_000 });

    expect(outcome.content).toBe('done');
    expect(outcome.attempts).toBe(1);
    expect(calls).toHaveLength(1);
    expect(calls[0].maxTokens).toBe(500);
    expect(calls[0].correlationId).toBe('job1:chunk:a');
    expect(calls[0].maxTokens).toBeLessThanOrEqual(chunkFitTokens(spec.messages, 270_000));
  });

  it('clamps a chunk to the time fit when the desired completion cannot fit and no seam exists', async () => {
    const { calls, runTurn } = recordingRunner(() => 'clamped');
    const spec: ChunkSpec = { id: 'big', messages: messages(3000), desiredMaxTokens: 1000 };
    const fit = chunkFitTokens(spec.messages, 180_000);
    expect(fit).toBeGreaterThanOrEqual(384);
    expect(fit).toBeLessThan(1000);

    const outcome = await executeChunk(spec, { jobId: 'job1', runTurn, timeoutMs: 180_000 });
    expect(outcome.content).toBe('clamped');
    expect(calls[0].maxTokens).toBe(fit);
  });

  it('refuses a chunk that cannot fit even the minimum useful completion, without burning a turn', async () => {
    const { calls, runTurn } = recordingRunner(() => 'never');
    const spec: ChunkSpec = { id: 'huge', messages: messages(9000), desiredMaxTokens: 1000 };
    await expect(
      executeChunk(spec, { jobId: 'job1', runTurn, timeoutMs: 60_000 }),
    ).rejects.toMatchObject({ code: 'CHUNK_CANNOT_FIT', chunkId: 'huge' });
    expect(calls).toHaveLength(0);
  });

  it('splits a chunk at the caller seam when the desired completion cannot fit', async () => {
    const { calls, runTurn } = recordingRunner((input) =>
      input.correlationId.endsWith(':s1') ? 'part-1' : 'part-2',
    );
    const spec: ChunkSpec = {
      id: 'parent',
      messages: messages(3000),
      desiredMaxTokens: 2000,
      split: () => [
        { id: 'parent:s1', messages: messages(600), desiredMaxTokens: 500 },
        { id: 'parent:s2', messages: messages(600), desiredMaxTokens: 500 },
      ],
    };
    const outcome = await executeChunk(spec, { jobId: 'job1', runTurn, timeoutMs: 180_000 });

    expect(outcome.content).toBeUndefined();
    expect(outcome.children?.map((child) => child.content)).toEqual(['part-1', 'part-2']);
    expect(calls.map((call) => call.correlationId)).toEqual([
      'job1:chunk:parent:s1',
      'job1:chunk:parent:s2',
    ]);
    for (const call of calls) {
      expect(call.maxTokens).toBeLessThanOrEqual(chunkFitTokens(call.messages, 180_000));
    }
  });

  it('retries only the failed chunk, never a completed one', async () => {
    const attempts = new Map<string, number>();
    const { calls, runTurn } = recordingRunner((input) => {
      const id = input.correlationId.replace('job1:chunk:', '').replace(/:retry\d+$/, '');
      const n = (attempts.get(id) ?? 0) + 1;
      attempts.set(id, n);
      if (id === 'b' && n === 1) return new Error('transient worker failure');
      return `content-${id}`;
    });
    const ctx = { jobId: 'job1', runTurn, timeoutMs: 270_000 };
    const a = await executeChunk({ id: 'a', messages: messages(300), desiredMaxTokens: 400 }, ctx);
    const b = await executeChunk({ id: 'b', messages: messages(300), desiredMaxTokens: 400 }, ctx);

    expect(a.content).toBe('content-a');
    expect(b.content).toBe('content-b');
    expect(b.attempts).toBe(2);
    expect(attempts.get('a')).toBe(1);
    expect(attempts.get('b')).toBe(2);
    expect(calls.filter((call) => call.correlationId.includes(':retry'))).toHaveLength(1);
    expect(calls.find((call) => call.correlationId.includes(':retry'))?.correlationId).toBe(
      'job1:chunk:b:retry1',
    );
  });

  it('treats content that fails validation as a failed attempt and retries the chunk', async () => {
    let n = 0;
    const { runTurn } = recordingRunner(() => {
      n += 1;
      return n === 1 ? 'not json' : '{"ok":true}';
    });
    const outcome = await executeChunk(
      {
        id: 'v',
        messages: messages(300),
        desiredMaxTokens: 400,
        validate: (content) => content.startsWith('{'),
      },
      { jobId: 'job1', runTurn, timeoutMs: 270_000 },
    );
    expect(outcome.content).toBe('{"ok":true}');
    expect(outcome.attempts).toBe(2);
  });

  it('fails the job with the chunk named after the bounded attempts are exhausted', async () => {
    const { calls, runTurn } = recordingRunner(() => new Error('worker down'));
    await expect(
      executeChunk(
        { id: 'doomed', messages: messages(300), desiredMaxTokens: 400 },
        { jobId: 'job1', runTurn, timeoutMs: 270_000 },
      ),
    ).rejects.toMatchObject({ code: 'CHUNK_FAILED', chunkId: 'doomed' });
    expect(calls).toHaveLength(2);
  });

  it('resumes a chunk from supplied completed content without running a turn', async () => {
    const { calls, runTurn } = recordingRunner(() => 'fresh');
    const outcome = await executeChunk(
      { id: 'done-before', messages: messages(300), desiredMaxTokens: 400 },
      {
        jobId: 'job1',
        runTurn,
        timeoutMs: 270_000,
        completedChunks: new Map([['done-before', 'stored content']]),
      },
    );
    expect(outcome).toMatchObject({ content: 'stored content', resumed: true, attempts: 0 });
    expect(calls).toHaveLength(0);
  });

  it('records the job spine in the ledger: start, assembly, completion, failure', async () => {
    await recordChunkedJobEvent('job9', 'started', 0);
    await recordChunkedJobEvent('job9', 'assembled', 1200);
    await recordChunkedJobEvent('job9', 'completed', 1300);
    await recordChunkedJobEvent('job9', 'failed', 50, new Error('boom'));

    expect(observations).toEqual([
      expect.objectContaining({
        kind: 'workflow',
        operation: 'ai.chunked_generation',
        status: 'running',
        correlationId: 'job9',
      }),
      expect.objectContaining({
        kind: 'workflow',
        operation: 'ai.chunked_generation.assembly',
        status: 'completed',
        correlationId: 'job9:assembly',
      }),
      expect.objectContaining({
        kind: 'workflow',
        operation: 'ai.chunked_generation',
        status: 'completed',
        correlationId: 'job9',
      }),
      expect.objectContaining({
        kind: 'workflow',
        operation: 'ai.chunked_generation',
        status: 'failed',
        correlationId: 'job9',
      }),
    ]);
    expect(new ChunkedGenerationError('CHUNK_FAILED', 'x')).toBeInstanceOf(Error);
  });
});
