/** Keep the HTTP response active while the owned model generates a validated draft.
 * Opt-in preserves the JSON contract for existing API consumers. Audit the inner
 * operation, so the recorded status is the commit result, not the stream's 200.
 */
export const GENERATION_MEDIA_TYPE = 'application/x-ndjson';
export const GENERATION_DEADLINE_MS = 240_000;

export function generationResponse(
  request: Request,
  generate: (signal: AbortSignal) => Promise<Response>,
): Promise<Response> | Response {
  const cancellation = new AbortController();
  const signal = AbortSignal.any([
    request.signal,
    cancellation.signal,
    AbortSignal.timeout(GENERATION_DEADLINE_MS),
  ]);
  if (!request.headers.get('accept')?.includes(GENERATION_MEDIA_TYPE)) return generate(signal);
  const encoder = new TextEncoder();
  let closed = false;
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (frame: unknown) => {
        if (!closed) controller.enqueue(encoder.encode(JSON.stringify(frame) + '\n'));
      };
      send({ type: 'progress' });
      heartbeat = setInterval(() => send({ type: 'progress' }), 10_000);
      void (async () => {
        try {
          const response = await generate(signal);
          send({ type: 'result', status: response.status, body: await response.json() });
        } catch {
          // A commit may already have run: never promise no debit or no saved draft.
          send({
            type: 'result',
            status: 503,
            body: {
              error:
                'The build connection ended. Check your saved websites before starting another build.',
            },
          });
        } finally {
          clearInterval(heartbeat);
          if (!closed) {
            closed = true;
            controller.close();
          }
        }
      })();
    },
    cancel() {
      closed = true;
      clearInterval(heartbeat);
      cancellation.abort();
    },
  });
  return new Response(stream, {
    headers: {
      'Content-Type': GENERATION_MEDIA_TYPE,
      'Cache-Control': 'no-store, no-transform',
      'X-Accel-Buffering': 'no',
    },
  });
}
