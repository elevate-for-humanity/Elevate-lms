import 'server-only';
import { resolveOwnedModelConnection } from '@/lib/ai/providers/owned-model-config.mjs';
import { ownedModelHeaders } from '@/lib/ai/providers/google-runtime-auth.mjs';

/**
 * Warm-on-arrival for the Invicta customer CPU pool (owner ruling,
 * Dec 29, 2026, 5:50 p.m. ET: "Warm-on-arrival only — $0 added").
 *
 * Engine separation (Dec 29, 2026) gave Invicta customer load its own
 * CPU capacity pool — elevate-owned-cpu-llm-customer, scale-to-zero,
 * min 0 — so a customer burst can no longer take the house pool's
 * seats. The owner declined that pool's warm floor (+~$158/mo for a
 * permanently warm instance) and chose this instead: when a customer
 * arrives at the studio, start the pool warming in the background.
 * The cold load (minutes — the same wake class the GPU tier's 480s
 * provider window exists for) is then paid while the customer is
 * still reading the studio and composing their first message, not
 * while their first call waits on it. Standing spend stays $0 added:
 * the pool's min stays 0, and one warm-up is a readiness poll plus a
 * single 1-token generation per arrival window — a house cost of
 * doing business that deliberately runs OUTSIDE the paid-inference
 * gateway and the provider's usage recording, so it can never meter
 * against a customer (no credits charged, no usage-ledger row).
 *
 * The warm is genuine, not a liveness ping: the readiness leg polls
 * the worker's /v1/models until it lists the served model — the
 * platform's own verified-readiness definition
 * (lib/ai/providers/owned-model-health.mjs) — which a cold worker
 * cannot answer until its container has started AND its model has
 * loaded; the serving leg then completes one real (1-token)
 * generation, so a warm this module reports is a pool that has
 * actually generated, not a container Cloud Run merely counts.
 *
 * Arrival surfaces call warmCustomerPoolOnArrival() and never await
 * it: the studio page (page load), the chat route (session start and
 * turns), and the jobs route (a job submission). Every call is
 * fire-and-forget — it cannot add latency to the page or fail a
 * customer's request — and an in-process guard coalesces arrivals:
 * one warm at a time, and no re-warm inside the hold window after a
 * success (Cloud Run keeps an idle instance briefly after its last
 * request, and the customer's own traffic extends that on its own).
 * The guard is per app instance by design: a few duplicate 1-token
 * warm-ups across instances are the bounded cost of not putting a
 * distributed lock on an optimization.
 */

/** The model the owned worker serves (SERVED_MODEL in
 * lib/ai/providers/elevate.ts); a readiness answer only counts when
 * the worker lists exactly this model, the health probe's rule. */
export const CUSTOMER_POOL_WARM_MODEL = 'elevate-admin-runtime';
/** A cold CPU worker's full load is minutes (the pool deploy's own
 * readiness budget is 240s); the warm's total budget covers it with
 * margin, and is spent in the background — never on a customer call. */
export const CUSTOMER_POOL_WARM_BUDGET_MS = 360_000;
export const CUSTOMER_POOL_POLL_INTERVAL_MS = 5_000;
export const CUSTOMER_POOL_PROBE_TIMEOUT_MS = 15_000;
/** After a successful warm, arrivals inside this window start no new
 * warm: the instance the warm started is still inside Cloud Run's
 * idle retention, and real customer traffic keeps it alive from
 * there. Slightly under that retention so a late-window arrival
 * re-warms rather than racing a shutdown. */
export const CUSTOMER_POOL_WARM_HOLD_MS = 12 * 60_000;
/** A failed warm (worker down, budget spent) backs off briefly so a
 * busy arrival stream cannot stampede a sick pool — the next
 * arrival after the backoff retries. */
export const CUSTOMER_POOL_WARM_FAILURE_BACKOFF_MS = 60_000;

export interface CustomerPoolConnection {
  base: string | null;
  token: string | null;
  tier?: string;
  pool?: string;
  configured: boolean;
}

export interface CustomerPoolWarmerDeps {
  resolveConnection: () => CustomerPoolConnection;
  headersFor: (
    base: string,
    token: string,
    options: { tier: 'cpu' },
  ) => Promise<Record<string, string>>;
  request: (url: string, init: RequestInit) => Promise<Response>;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
}

async function runCustomerPoolWarm(
  deps: CustomerPoolWarmerDeps,
  connection: CustomerPoolConnection,
): Promise<boolean> {
  const base = connection.base as string;
  const token = connection.token as string;
  const deadline = deps.now() + CUSTOMER_POOL_WARM_BUDGET_MS;
  // Readiness leg: any request starts a cold container; /v1/models
  // only answers with the served model listed once the worker's
  // model is loaded, so poll it until it says so (or the budget —
  // sized from the measured cold path — is spent).
  let ready = false;
  while (deps.now() < deadline) {
    try {
      const headers = await deps.headersFor(base, token, { tier: 'cpu' });
      const response = await deps.request(`${base}/v1/models`, {
        method: 'GET',
        redirect: 'error',
        cache: 'no-store',
        headers,
        signal: AbortSignal.timeout(CUSTOMER_POOL_PROBE_TIMEOUT_MS),
      });
      if (response.ok) {
        const body = (await response.json().catch(() => null)) as {
          data?: Array<{ id?: string }>;
        } | null;
        if (
          Array.isArray(body?.data) &&
          body.data.some((model) => model?.id === CUSTOMER_POOL_WARM_MODEL)
        ) {
          ready = true;
          break;
        }
      } else {
        await response.body?.cancel().catch(() => undefined);
      }
    } catch {
      // A cold worker refuses, resets, and times out while loading —
      // all of those are "not ready yet", never an arrival-facing error.
    }
    if (deps.now() + CUSTOMER_POOL_POLL_INTERVAL_MS >= deadline) break;
    await deps.sleep(CUSTOMER_POOL_POLL_INTERVAL_MS);
  }
  if (!ready) return false;
  // Serving leg: one minimal REAL generation (a single token), so the
  // warm ends only when the pool has actually generated — and the
  // customer's first call inherits a worker whose generation path is
  // already exercised, not merely a loaded process.
  try {
    const headers = await deps.headersFor(base, token, { tier: 'cpu' });
    const response = await deps.request(`${base}/v1/chat/completions`, {
      method: 'POST',
      redirect: 'error',
      headers,
      body: JSON.stringify({
        model: CUSTOMER_POOL_WARM_MODEL,
        messages: [{ role: 'user', content: 'ok' }],
        max_tokens: 1,
        temperature: 0,
      }),
      signal: AbortSignal.timeout(Math.max(30_000, deadline - deps.now())),
    });
    await response.body?.cancel().catch(() => undefined);
    return response.ok;
  } catch {
    return false;
  }
}

export function createCustomerPoolWarmer(deps: CustomerPoolWarmerDeps) {
  let inFlight: Promise<void> | null = null;
  let nextWarmAt = 0;

  function warmOnArrival(): void {
    try {
      if (inFlight || deps.now() < nextWarmAt) return;
      const connection = deps.resolveConnection();
      // Only the customer's own CPU pool is warmed. An unconfigured
      // customer pool resolves to the house endpoint (pool 'house'),
      // which is already warm — warming it would spend effort heating
      // the house. A GPU resolution (pool 'gpu') is the one shared
      // GPU tier, whose wake is the provider's own wake-retry
      // contract and is gated by subscription tier per call — an
      // arrival must never wake it for a CPU-tier customer.
      if (
        !connection ||
        !connection.configured ||
        connection.tier !== 'cpu' ||
        connection.pool !== 'customer' ||
        !connection.base ||
        !connection.token
      ) {
        return;
      }
      inFlight = runCustomerPoolWarm(deps, connection)
        .then((served) => {
          nextWarmAt =
            deps.now() +
            (served
              ? CUSTOMER_POOL_WARM_HOLD_MS
              : CUSTOMER_POOL_WARM_FAILURE_BACKOFF_MS);
        })
        .catch(() => {
          nextWarmAt = deps.now() + CUSTOMER_POOL_WARM_FAILURE_BACKOFF_MS;
        })
        .finally(() => {
          inFlight = null;
        });
    } catch {
      // Warming is an optimization. It must never surface on a
      // customer's page, chat turn, or job submission.
    }
  }

  return {
    warmOnArrival,
    /** Diagnostic/test seam: resolves when no warm is in flight. */
    whenIdle: (): Promise<void> => inFlight ?? Promise.resolve(),
  };
}

const defaultWarmer = createCustomerPoolWarmer({
  resolveConnection: () => {
    const connection = resolveOwnedModelConnection(process.env, {
      pool: 'customer',
    });
    return {
      base: connection.base,
      token: connection.token,
      tier: connection.tier,
      pool: connection.pool,
      configured: connection.configured,
    };
  },
  headersFor: ownedModelHeaders,
  request: (url, init) => fetch(url, init),
  now: () => Date.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
});

/**
 * Fire-and-forget arrival warm for the Invicta customer pool. Call
 * it on customer arrival surfaces; it returns immediately, starts at
 * most one background warm per window, and never throws.
 */
export function warmCustomerPoolOnArrival(): void {
  defaultWarmer.warmOnArrival();
}
