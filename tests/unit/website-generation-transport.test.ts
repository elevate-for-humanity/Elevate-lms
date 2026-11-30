// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { generationResponse } from '@/lib/website-builder/generation-response';
import { readGenerationResponse } from '@/lib/website-builder/read-generation-response';

afterEach(() => vi.useRealTimers());
const request = () =>
  new Request('https://example.com/generate', { headers: { accept: 'application/x-ndjson' } });

describe('website generation transport', () => {
  it('flushes progress before inference finishes, then returns only the committed draft', async () => {
    let finish!: (r: Response) => void;
    const operation = new Promise<Response>((resolve) => {
      finish = resolve;
    });
    const response = await generationResponse(request(), () => operation);
    const reader = response.body!.getReader();
    const first = await reader.read();
    expect(new TextDecoder().decode(first.value)).toBe('{"type":"progress"}\n');
    finish(Response.json({ website: { id: 'saved' }, generated: true }, { status: 201 }));
    const final = await reader.read();
    expect(JSON.parse(new TextDecoder().decode(final.value))).toEqual({
      type: 'result',
      status: 201,
      body: { website: { id: 'saved' }, generated: true },
    });
    expect((await reader.read()).done).toBe(true);
  });

  it('keeps long generation active and preserves the final failure status', async () => {
    vi.useFakeTimers();
    let finish!: (r: Response) => void;
    const response = await generationResponse(
      request(),
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const reader = response.body!.getReader();
    await reader.read();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(new TextDecoder().decode((await reader.read()).value)).toContain('progress');
    finish(Response.json({ error: 'Validation failed. No credits charged.' }, { status: 422 }));
    const final = JSON.parse(new TextDecoder().decode((await reader.read()).value));
    expect(final.status).toBe(422);
    expect((await reader.read()).done).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('aborts inference when the browser cancels and stops heartbeats', async () => {
    vi.useFakeTimers();
    let signal!: AbortSignal;
    const response = await generationResponse(request(), (value) => {
      signal = value;
      return new Promise(() => {});
    });
    await response.body!.cancel();
    expect(signal.aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('retains JSON for existing API clients', async () => {
    const response = await generationResponse(
      new Request('https://example.com/generate'),
      async () => Response.json({ error: 'Not signed in' }, { status: 401 }),
    );
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: 'Not signed in' });
  });

  it('consumes split frames without mistaking progress for a saved draft', async () => {
    const bytes = new TextEncoder().encode(
      '{"type":"progress"}\n{"type":"result","status":201,"body":{"website":{"id":"café"},"generated":true}}\n',
    );
    const stream = new ReadableStream({
      start(c) {
        for (const b of bytes) c.enqueue(new Uint8Array([b]));
        c.close();
      },
    });
    expect(
      await readGenerationResponse(
        new Response(stream, { headers: { 'content-type': 'application/x-ndjson' } }),
      ),
    ).toEqual({ website: { id: 'café' }, generated: true });
  });

  it.each([
    'upstream connect error or disconnect/reset before headers',
    '<html>504 Gateway Timeout</html>',
  ])('handles gateway failure without a parser exception or false save claim: %s', async (text) => {
    await expect(readGenerationResponse(new Response(text, { status: 502 }))).rejects.toThrow(
      'Check your saved websites',
    );
  });

  it('rejects a truncated stream and a streamed validation error', async () => {
    const headers = { 'content-type': 'application/x-ndjson' };
    await expect(
      readGenerationResponse(new Response('{"type":"progress"}\n', { headers })),
    ).rejects.toThrow('Check your saved websites');
    await expect(
      readGenerationResponse(
        new Response('{"type":"result","status":422,"body":{"error":"Validation failed"}}\n', {
          headers,
        }),
      ),
    ).rejects.toThrow('Validation failed');
  });
});
