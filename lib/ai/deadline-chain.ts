/**
 * Deadline chain for routes that run the Elevate-owned model.
 *
 * The defect this pins (proven 2026-12-23 on the website generator): a
 * route-level deadline BELOW the owned provider's own request clamp kills
 * a job while the provider is still inside its configured timeout, so the
 * job can never complete. The chain must read, at every layer:
 *
 *   provider clamp (270s) < route deadline (285s) < route maxDuration (300s)
 *
 * - The provider clamp is elevateRequestTimeoutMs() in
 *   lib/ai/providers/elevate.ts: a single owned-model request may run up
 *   to 270s (ELEVATE_LLM_TIMEOUT_MS, clamped to [30s, 270s]).
 * - A long job (generation, course build, repair, studio run) therefore
 *   gets a 285s route deadline: above the clamp, below maxDuration, with
 *   cleanup margin before the platform terminates the function.
 * - A job that genuinely cannot fit one request window does NOT get a
 *   bigger constant: it belongs on the queued/background path (the
 *   Ultimate Course Builder worker queue is that path for full course
 *   builds; the PARIS repair queue is that path for repairs).
 *
 * Interactive chat routes keep deliberately shorter, product-bounded
 * deadlines (a visitor widget cutoff, a chat turn) and are recorded in
 * the manifest as 'interactive' so the distinction is explicit, not
 * accidental.
 *
 * Alignment is STRUCTURAL, not test-enforced (owner directive,
 * Dec 23, 2026: a drifted route gets FIXED, not failed):
 * - Every in-code deadline consumes the constants below
 *   (LONG_JOB_DEADLINE_MS / longJobDeadlineSignal) — routes and lib
 *   consumers never carry their own literal, so a value cannot drift
 *   silently at the expression level.
 * - A route's `maxDuration` export is platform-level segment config
 *   and must remain a literal in the route file; that literal is kept
 *   equal to LONG_JOB_MAX_DURATION_SECONDS by the sync
 *   (scripts/sync-deadline-chain.mjs, `pnpm sync:deadline-chain`),
 *   which rewrites a drifted literal to the chain value.
 * - tests/unit/ai-deadline-chain.test.ts is the GUARD on that fix: it
 *   asserts the sync output is applied (committed values match the
 *   chain and the sync reports no drift), not the remedy itself.
 */
export const OWNED_PROVIDER_CLAMP_MS = 270_000;
export const LONG_JOB_DEADLINE_MS = 285_000;
export const LONG_JOB_MAX_DURATION_SECONDS = 300;

/**
 * The ai-lanes-drain worker chain (Dec 27, 2026). The drain is a QUEUE
 * WORKER invocation, not a long job: one tick hosts many queued tasks,
 * and a hosted crew review is itself a long job under the provider
 * clamp. Its chain therefore reads:
 *
 *   provider clamp (270s) < crew hosting requirement (clamp + 30s
 *   finish margin = 300s of REMAINING tick budget) < drain tick
 *   budget (900s)
 *
 * The middle term is enforced where the claim happens: the lane engine
 * starts a crew review only when the hosting tick's remaining budget
 * covers the requirement (the hostDeadlineAt dep in
 * lib/ai/lizzy/engine.ts), so a hosted review can always outlive its
 * host. The defect this closes: a review started ~2 minutes into a
 * 300s drain tick died with the tick seconds before its provider
 * window closed — the orphan reaper rescued the piece, but binding
 * then refused the post-verdict completion, so the review's work was
 * discarded either way. The 900s budget is stamped at every layer that
 * can cut the tick: the route's maxDuration literal, the Admin
 * service's Cloud Run request timeout (deploy-admin.yml), the cron
 * sweep's curl leash (cron-scheduler.yml) and the pg_net wake timeout
 * (migration 20261227230000). Hosts that cannot meet the requirement
 * (the 60s agent-queue-drain route, in-process triggers) pass a
 * hostDeadlineAt already inside it, so crew pieces stay queued for a
 * drain tick that can host them instead of dying in a small host.
 */
export const AI_LANES_DRAIN_BUDGET_MS = 900_000;
export const CREW_REVIEW_FINISH_MARGIN_MS = 30_000;

/** Fresh signal per request — an AbortSignal is single-use. */
export function longJobDeadlineSignal(): AbortSignal {
  return AbortSignal.timeout(LONG_JOB_DEADLINE_MS);
}

export type AiRouteDeadlineEntry = {
  route: string;
  job: 'generation' | 'course-build' | 'repair' | 'studio' | 'interactive';
  /** Route `maxDuration` export in seconds; null when the route sets none. */
  maxDurationSeconds: number | null;
  /** Route-level inference deadline in ms; null when the provider clamp is the only deadline. */
  deadlineMs: number | null;
  /**
   * 'aligned' — chain satisfies clamp < deadline < maxDuration, maintained
   *   structurally (constant consumption + the deadline sync); the contract
   *   test guards that the sync output is applied.
   * 'background' — the long job runs on a queued/background path; the route
   *   itself only enqueues or serves bounded sub-jobs.
   * 'interactive' — deliberately bounded below the clamp for a live
   *   conversation/widget; not a long job.
   * 'lands-with-generator-fix' — aligned by commit 12500397 on
   *   fix/website-generator-deadline-20261223; documented here, enforced
   *   once that branch lands in the same train.
   */
  disposition: 'aligned' | 'background' | 'interactive' | 'lands-with-generator-fix';
  note?: string;
};

export const AI_ROUTE_DEADLINE_CHAIN: readonly AiRouteDeadlineEntry[] = [
  // ── Long jobs, aligned in this change ──────────────────────────────────
  {
    route: 'apps/marketing/app/api/apps/website-builder/sites/[websiteId]/paris/route.ts',
    job: 'generation', maxDurationSeconds: 300, deadlineMs: LONG_JOB_DEADLINE_MS,
    disposition: 'aligned',
    note: 'Was maxDuration 60 with no route deadline: every full-site PARIS edit was killed at 60s.',
  },
  {
    route: 'apps/admin/app/api/admin/dev-studio/chat/route.ts',
    job: 'studio', maxDurationSeconds: 300, deadlineMs: LONG_JOB_DEADLINE_MS,
    disposition: 'aligned',
    note: 'Was a 60s ordinary deadline under a 300s maxDuration: long studio answers died at 60s.',
  },
  {
    route: 'apps/admin/app/api/admin/dev-studio/execute/route.ts',
    job: 'studio', maxDurationSeconds: 300, deadlineMs: LONG_JOB_DEADLINE_MS,
    disposition: 'aligned',
    note: 'Was maxDuration 120 with no route deadline on its aiChat calls.',
  },
  {
    route: 'apps/admin/app/api/admin/dev-studio/course-edit/route.ts',
    job: 'course-build', maxDurationSeconds: 300, deadlineMs: LONG_JOB_DEADLINE_MS,
    disposition: 'aligned',
    note: 'Was maxDuration 120 with no route deadline on the paid-inference dispatch.',
  },
  {
    route: 'apps/admin/app/api/admin/courses/ai-builder/chat/route.ts',
    job: 'course-build', maxDurationSeconds: 300, deadlineMs: LONG_JOB_DEADLINE_MS,
    disposition: 'aligned',
    note: 'Was maxDuration 120 with no route deadline on the builder chat dispatch.',
  },
  {
    route: 'apps/admin/app/api/admin/course-builder/ai-write/route.ts',
    job: 'course-build', maxDurationSeconds: 300, deadlineMs: LONG_JOB_DEADLINE_MS,
    disposition: 'aligned',
    note: 'Was maxDuration 60: a full lesson package generation was killed at 60s.',
  },
  {
    route: 'apps/lms/app/api/ai/generate-course/route.ts',
    job: 'course-build', maxDurationSeconds: 300, deadlineMs: LONG_JOB_DEADLINE_MS,
    disposition: 'aligned',
    note: 'Was maxDuration 60. Full course/module/lesson builds stay retired here (410) and run on the queued Ultimate builder; the live quiz/objectives/images modes are synchronous generation and are aligned.',
  },
  {
    route: 'apps/lms/app/api/ai/generate-script/route.ts',
    job: 'generation', maxDurationSeconds: 300, deadlineMs: LONG_JOB_DEADLINE_MS,
    disposition: 'aligned',
    note: 'Was maxDuration 60 with no route deadline on the script generation call.',
  },
  {
    route: 'apps/marketing/app/api/blog/generate/route.ts',
    job: 'generation', maxDurationSeconds: 300, deadlineMs: LONG_JOB_DEADLINE_MS,
    disposition: 'aligned',
    note: 'Was maxDuration 60 across two sequential aiChat calls (article, then title/excerpt).',
  },
  {
    route: 'apps/admin/app/api/social-media/generate/route.ts',
    job: 'generation', maxDurationSeconds: 300, deadlineMs: LONG_JOB_DEADLINE_MS,
    disposition: 'aligned',
    note: 'Had no maxDuration export and no route deadline on the generation call.',
  },
  {
    route: 'apps/admin/app/api/cron/paris-code-repair/route.ts',
    job: 'repair', maxDurationSeconds: 300, deadlineMs: LONG_JOB_DEADLINE_MS,
    disposition: 'aligned',
    note: 'The repair request deadline in lib/devstudio/paris-code-engineer.ts (repairRequestDeadline) consumes LONG_JOB_DEADLINE_MS from this module — no local literal.',
  },
  // ── Long job aligned by the generator fix branch ───────────────────────
  {
    route: 'apps/marketing/app/api/apps/website-builder/ai-generate/route.ts',
    job: 'generation', maxDurationSeconds: 300, deadlineMs: LONG_JOB_DEADLINE_MS,
    disposition: 'aligned',
    note: 'GENERATION_DEADLINE_MS in lib/website-builder/generation-response.ts consumes LONG_JOB_DEADLINE_MS from this module — no local literal. The synchronous path serves briefs that fit the window; oversize generations start a durable job here (async: true -> 202) and complete through the jobs route above — never by raising this deadline.',
  },
  // ── Background paths: the job cannot fit a request window ─────────────
  {
    route: 'apps/marketing/app/api/apps/website-builder/ai-generate/jobs/[jobId]/route.ts',
    job: 'generation', maxDurationSeconds: 300, deadlineMs: null,
    disposition: 'background',
    note: 'Durable async website generation (Dec 24, 2026 cure): the ai-generate route starts a website_generation_jobs row (202); this route ADVANCES it in bounded slices — chunk turns sized to the 285s chain window (a smaller window fits no chunk turn at all on the prefill-bound owned model), a 270s start budget that pauses cleanly between chunks, every finished chunk checkpointed to the job row — and runs the validation + commit path on the advance that finishes. Generation as a whole routinely exceeds 285s on the owned CPU model (both Dec 24 attempts died at ~272-285s), so it must never again be squeezed into one request; the synchronous route remains for briefs that fit.',
  },
  {
    route: 'apps/admin/app/api/admin/dev-studio/engineering/route.ts',
    job: 'repair', maxDurationSeconds: 300, deadlineMs: null,
    disposition: 'background',
    note: 'Enqueues a durable PARIS repair and returns 202; the repair itself runs through the repair queue/cron path above, never inside this request.',
  },
  {
    route: 'apps/admin/app/api/admin/dev-studio/own-engine/route.ts',
    job: 'repair', maxDurationSeconds: 30, deadlineMs: null,
    disposition: 'background',
    note: 'Submits to the signed PARIS repair queue and returns the ledger receipt; execution is the queued repair path, never this request.',
  },
  {
    route: 'apps/admin/app/api/cron/ai-lanes-drain/route.ts',
    job: 'repair', maxDurationSeconds: 900, deadlineMs: null,
    disposition: 'background',
    note: 'Queue-worker tick (AI_LANES_DRAIN_BUDGET_MS chain above): hosts queued lane tasks, claiming a crew review only when the tick\'s remaining budget exceeds the provider clamp + finish margin, so the review always outlives its host. NOT an aligned long-job entry — the sync must never rewrite this literal to 300.',
  },
  // ── Interactive routes: deliberately bounded, not long jobs ───────────
  {
    route: 'apps/marketing/app/api/ai-chat/route.ts',
    job: 'interactive', maxDurationSeconds: 180, deadlineMs: 120_000,
    disposition: 'interactive',
    note: 'Public AI chat turn (INFERENCE_TIMEOUT_MS). A single conversational turn, not a job.',
  },
  {
    route: 'apps/lms/app/api/ai-chat/route.ts',
    job: 'interactive', maxDurationSeconds: 120, deadlineMs: 110_000,
    disposition: 'interactive',
    note: 'Learner chat turn with an explicit 110s inference deadline.',
  },
  {
    route: 'apps/marketing/app/api/tenant-sites/paris/route.ts',
    job: 'interactive', maxDurationSeconds: 60, deadlineMs: 45_000,
    disposition: 'interactive',
    note: 'Public tenant-site widget; the 45s bound is a documented product cutoff (widget returns before its 55s cutoff, maxTokens 500).',
  },
  {
    route: 'apps/lms/app/api/learner/ellie/route.ts',
    job: 'interactive', maxDurationSeconds: 60, deadlineMs: null, disposition: 'interactive',
  },
  {
    route: 'apps/lms/app/api/ai-tutor/chat/route.ts',
    job: 'interactive', maxDurationSeconds: 60, deadlineMs: null, disposition: 'interactive',
  },
  {
    route: 'apps/lms/app/api/ai-instructor/hvac/route.ts',
    job: 'interactive', maxDurationSeconds: 60, deadlineMs: null, disposition: 'interactive',
  },
  {
    route: 'apps/admin/app/api/admin/ai-assistant/route.ts',
    job: 'interactive', maxDurationSeconds: 60, deadlineMs: null, disposition: 'interactive',
  },
  {
    route: 'apps/admin/app/api/platform/agent-chat/route.ts',
    job: 'interactive', maxDurationSeconds: 60, deadlineMs: null, disposition: 'interactive',
  },
  {
    route: 'apps/marketing/app/api/tenant-sites/hiring/route.ts',
    job: 'interactive', maxDurationSeconds: 60, deadlineMs: null, disposition: 'interactive',
  },
  {
    route: 'apps/marketing/app/api/apps/context-advisor/route.ts',
    job: 'interactive', maxDurationSeconds: null, deadlineMs: null, disposition: 'interactive',
    note: 'No maxDuration export; short advisor turns only.',
  },
  {
    route: 'apps/lms/app/api/onboarding/launch/route.ts',
    job: 'interactive', maxDurationSeconds: null, deadlineMs: null, disposition: 'interactive',
    note: 'No maxDuration export; short onboarding turns only.',
  },
  {
    route: 'apps/lms/app/api/courses/[courseId]/tutor/route.ts',
    job: 'interactive', maxDurationSeconds: null, deadlineMs: null, disposition: 'interactive',
    note: 'No maxDuration export; per-lesson tutor turns only.',
  },
  {
    route: 'apps/admin/app/api/analytics/analytics/dropout-risk/route.ts',
    job: 'interactive', maxDurationSeconds: 60, deadlineMs: null, disposition: 'interactive',
    note: 'Bounded per-student analytics completion, not a long job.',
  },
  {
    route: 'apps/admin/app/api/admin/integrations/gemini/test/route.ts',
    job: 'interactive', maxDurationSeconds: null, deadlineMs: null, disposition: 'interactive',
    note: 'Provider connectivity test ping.',
  },
];
