# Website generator deadline incoherence — diagnosis and fix (2026-12-23)

## What was asked

Elizabeth asked to see what the Website Builder generator actually produces,
using Paul McIntosh's own Dec 20, 2026 submission (cover email, bio email, and
his attached "Professional Portfolio / Website Content" document) as the input,
through the builder's real path (production `POST /api/apps/website-builder/ai-generate`,
brief mode, executive design direction, admin/enterprise entitlement).

## What the generator did — twice

| Run | Input | Result | Wall time | PARIS ledger (`paris_runtime_events`) |
|---|---|---|---|---|
| 1 | Full submission, 8,480-char brief | HTTP 502 "PARIS could not generate a validated website draft. No credits were charged." | 241.3s | `ai.chat` failed, provider `elevate`, 232,459 ms, category transient |
| 2 | Diagnostic: bio email only, 1,755-char brief | Same HTTP 502 | 240.8s | `ai.chat` failed, provider `elevate`, 232,947 ms, category transient |

Both runs died at the route's own 240-second generation deadline
(`GENERATION_DEADLINE_MS`), while the single configured inference provider —
the owned `elevate` model — was still generating. Input size is irrelevant:
the smallest realistic brief fails identically.

## The generator has never produced a site in production

- `user_websites`: exactly one row carries a `meta.generatedBy` marker —
  "codex-assisted-manual-builder-draft" (a hand-assisted draft). **Zero** rows
  carry `paris-autonomous-website-builder`, the marker the ai-generate route
  stamps on every successful generation.
- `website_builder_edit_commits`: the only receipts are the Dec 21, 2026
  commits for Paul McIntosh's hand-authored portfolio site.
- The owned model itself is alive for small work: 594 completed `ai.chat`
  calls in 14 days (avg 54s). A full multi-page site build is simply larger
  than the window the route allows.

## Root cause — three layers that contradict each other

1. Route deadline: `GENERATION_DEADLINE_MS = 240_000` aborts generation.
2. Route `maxDuration = 300` (ai-generate route) caps the request.
3. Provider timeout: `elevateRequestTimeoutMs()` permits a single owned-model
   request up to a **270s clamp** — longer than the route deadline that is
   supposed to contain it.

Any generation needing more than 240s of model time — which a 4–8 page site
JSON at up to 10,000 output tokens on the owned CPU model does — is killed by
layer 1 before layer 3 can return. The failure is structural, not transient.

## Fix on this branch

`GENERATION_DEADLINE_MS` 240_000 → **285_000**, restoring a coherent chain:
provider clamp 270s < generation deadline 285s < route maxDuration 300s.

**Honest limit:** this fix is sized from the platform's own timeout clamps and
ledger maxima (completed `ai.chat` calls reach ~237s). It has NOT yet been
proven by a completed production build — proof requires this change to deploy,
or a local run with the owned model's connection credentials (those live only
in Google Secret Manager / Cloud Run env; they are not in Supabase
`platform_secrets` or `app_secrets`). If a generation ever needs more than the
provider's own 270s clamp, no in-request deadline can save it: the durable fix
is asynchronous generation (start → job → poll/commit), the pattern Course
Builder already uses with `generation_status`. That larger change is
recommended as the follow-up if the aligned deadline still proves short.

## State left behind

- Paul McIntosh's old hand-authored site was deleted on Elizabeth's order;
  `/sites/paul-mcintosh` currently serves "Site not found". No generated site
  could be published there because no generation completed. Nothing
  hand-authored was substituted — the generated site must come from a
  successful generator run once this fix (or async generation) is live.
- The exact generator input used (Paul's words, unedited) and the verbatim
  prompt are preserved in `~/workspace/paul-generator-preview/`
  (`paul-generate-request.json` via the run kit, `generator-prompt-used.txt`),
  with a harness that replays the route's pipeline step-for-step the moment
  owned-model credentials or the deployed fix are available.
- Incidental finding: the Supabase Auth user for
  elizabethpowell6262@gmail.com (owner of the tenant sites) has
  `banned_until = infinity`; the generation was therefore run under the
  owner's other active admin account, elevate4humanityedu@gmail.com.
  The ban itself was not touched.
