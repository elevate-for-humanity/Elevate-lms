import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  verifySyntheticLearner,
  verifyServingPair,
  needsParisProof,
  hasSuccessfulProductionProof,
  sourceFingerprint,
  lms,
  marketing,
} from "./paris-production-acceptance.mjs";
const sha = "a".repeat(40),
  old = "b".repeat(40);
const binding = {
  expectedEmail: "qa@fixtures.invalid",
  projectUrl: "https://cuxzzpsyufcewtmicszk.supabase.co",
  sessionUser: {
    id: "b44c6818-f963-47e1-aac4-59345569562b",
    email: "qa@fixtures.invalid",
  },
};
const actor = {
  ...binding.sessionUser,
  app_metadata: { qa_e2e: true, role: "student", qa_run_id: "fixture-123" },
};
test("production PARIS requires the exact session holder and trusted QA metadata before access", () => {
  assert.doesNotThrow(() =>
    verifySyntheticLearner({ ...binding, authUser: actor }),
  );
  for (const changed of [
    { id: "x" },
    { email: "other@fixtures.invalid" },
    { app_metadata: { ...actor.app_metadata, qa_e2e: false } },
    { app_metadata: { ...actor.app_metadata, role: "admin" } },
    { app_metadata: { ...actor.app_metadata, qa_run_id: "" } },
    { app_metadata: {}, user_metadata: actor.app_metadata },
  ])
    assert.throws(
      () =>
        verifySyntheticLearner({
          ...binding,
          authUser: { ...actor, ...changed },
        }),
      /ATTESTATION_FAILED/,
    );
  assert.throws(
    () =>
      verifySyntheticLearner({
        ...binding,
        projectUrl: "https://unknown.example",
        authUser: actor,
      }),
    /CONFIGURATION_INVALID/,
  );
});
function origin(stalePath) {
  return async (url) => {
    const service = url.startsWith(lms)
        ? "lms"
        : url.startsWith(marketing)
          ? "marketing"
          : "bad",
      commit = url === stalePath ? old : sha;
    return Response.json(
      url.endsWith("/api/version")
        ? { service, commitSha: commit }
        : {
            service,
            commit,
            revision: service + "-0001",
            ready: true,
            healthy: true,
            dependencies: { supabase: { ok: true } },
          },
    );
  };
}
test("checks both canonical serving versions and health before accepting the release", async () => {
  assert.equal((await verifyServingPair(sha, origin())).length, 2);
  for (const base of [marketing, lms])
    for (const path of ["/api/version", "/api/health"])
      await assert.rejects(
        verifyServingPair(sha, origin(base + path)),
        /MISMATCH/,
      );
});
test("avoids new inference on unchanged surfaces and detects a feature shipped after an earlier pending merge", async () => {
  const options = {
    sha,
    initial: async () => [
      { service: "marketing", commit: old },
      { service: "lms", commit: old },
    ],
    currentBlob: () => sha,
    priorProof: async () => true,
    readPreviousBlob: async () => sha,
  };
  assert.equal(await needsParisProof(options), false);
  for (const file of [
    "components/paris/ParisDocuments.tsx",
    "apps/marketing/app/account/ai-team/page.tsx",
    "supabase/migrations/20261207100023_paris_chat_document_namespace_server_only.sql",
  ]) {
    assert.equal(
      await needsParisProof({
        ...options,
        readPreviousBlob: async (_commit, path) => (path === file ? null : sha),
      }),
      true,
    );
  }
  await assert.rejects(
    needsParisProof({
      ...options,
      initial: async () => [{ service: "lms", commit: "unknown" }],
    }),
    /BASE_MISSING/,
  );
});
test("requires the original schema and both rollouts and never gives the browser service-role credentials", () => {
  const release = readFileSync(
    ".github/workflows/release-approved-google-web.yml",
    "utf8",
  )
    .split("  paris-documents-acceptance:\n")[1]
    .split("\n  independent-cutover:")[0];
  assert.match(release, /needs: \[schema-admission, schema, marketing, lms\]/);
  assert.match(release, /paris_documents: true/);
  const qa = readFileSync(
    ".github/workflows/registered-apprenticeship-e2e.yml",
    "utf8",
  ).split("  paris-document-proof:\n")[1];
  assert.match(qa, /environment: production/);
  assert.doesNotMatch(qa, /PRODUCTION_E2E_LEARNER_|GITHUB_ENV/);
  assert.match(qa, /id: paris_identity/);
  for (const key of ["email", "password", "actor"]) {
    assert.ok(qa.includes("steps.paris_identity.outputs." + key));
  }
  assert.match(qa, /production-acceptance.mjs verify/);
  assert.doesNotMatch(qa, /--trace|playwright-report\/|storageState\.json/);
  const steps = qa.split(/\n {6}- /);
  const commands = steps.map((step) => step.match(/^ {8}run: (.+)$/m)?.[1]);
  const preflight = "node scripts/qa/paris-workspace-fixture.mjs preflight";
  const browser = "node tests/browser/paris-production-workspace.mjs";
  const cleanup = "node scripts/qa/paris-workspace-fixture.mjs cleanup";
  const receipt = steps.findIndex((step) =>
    step.startsWith(
      "name: Retain the credential-free exact-commit PARIS receipt",
    ),
  );
  assert.ok(
    commands.indexOf(preflight) >= 0 &&
      commands.indexOf(preflight) < commands.indexOf(browser),
  );
  assert.ok(
    commands.indexOf(browser) < commands.indexOf(cleanup) &&
      commands.indexOf(cleanup) < receipt,
  );
  // Enforce step-scoped teardown credentials and reject them everywhere else, including the job environment.
  assert.deepEqual(
    commands.filter((_, i) => steps[i].includes("SUPABASE_SERVICE_ROLE_KEY")),
    [preflight, cleanup],
  );
  assert.match(
    steps[commands.indexOf(cleanup)],
    /if: always\(\) && steps\.paris_identity\.outcome != 'skipped'/,
  );
  assert.doesNotMatch(steps[receipt], /^ {8}if:|continue-on-error:/m);
  assert.match(steps[receipt], /path: paris-production-receipt\.json/);
});

const fingerprint = "d".repeat(64);
function proofEvidence(change = {}) {
  const name = "paris-production-attempt-" + fingerprint;
  const current = {
    id: 50,
    name,
    expired: false,
    created_at: "2026-12-01T05:00:01Z",
    workflow_run: {
      id: 11,
      head_branch: "main",
      head_sha: sha,
      repository_id: 6,
      head_repository_id: 6,
    },
  };
  const run = {
    id: 11,
    head_sha: sha,
    head_branch: "main",
    path: ".github/workflows/release-approved-google-web.yml",
    head_repository: { full_name: "elevate-for-humanity/Elevate-lms" },
    event: "workflow_dispatch",
    status: "completed",
    run_attempt: 2,
  };
  const job = {
    name: "paris-documents-acceptance / Authenticate, recover and reopen PARIS at the deployed release",
    run_id: 11,
    run_attempt: 2,
    started_at: "2026-12-01T05:00:00Z",
    completed_at: "2026-12-01T05:09:00Z",
    status: "completed",
    conclusion: "success",
    steps: [
      "Record this production verification attempt",
      "Verify QA identity, owned reply recovery and immutable document reopening",
      "Retain the credential-free exact-commit PARIS receipt",
    ].map((name) => ({ name, conclusion: "success" })),
  };
  return async (path) => {
    if (path.startsWith("actions/artifacts?name=" + name + "&"))
      return {
        artifacts: change.empty ? [] : [{ ...current, ...change.artifact }],
      };
    if (path === "actions/runs/11") return { ...run, ...change.run };
    if (path === "actions/runs/11/attempts/2/jobs?per_page=100&page=1")
      return { total_count: 1, jobs: [{ ...job, ...change.job }] };
    if (path.startsWith("actions/workflows/"))
      return { workflow_runs: [], total_count: 0 };
    throw Error("Unexpected proof query: " + path);
  };
}
test("matching production proof requires the trusted current attempt, successful browser job and receipt upload", async () => {
  assert.equal(
    await hasSuccessfulProductionProof(fingerprint, proofEvidence()),
    true,
  );
  for (const change of [
    { empty: true },
    { artifact: { expired: true } },
    { artifact: { created_at: "2025-01-01T00:00:00Z" } },
    { run: { event: "pull_request" } },
    { run: { path: ".github/workflows/ci.yml" } },
    { run: { status: "queued" } },
    { run: { head_sha: old } },
    { job: { conclusion: "failure" } },
    { job: { run_attempt: 1 } },
    { job: { steps: [] } },
    { job: { name: "An unrelated successful job" } },
  ]) {
    assert.equal(
      await hasSuccessfulProductionProof(fingerprint, proofEvidence(change)),
      false,
    );
  }
});
test("a new failure prevents older proof for the same sources from being reused", async () => {
  const prev = proofEvidence(),
    name = "paris-production-attempt-" + fingerprint;
  const api = async (path) => {
    if (path.startsWith("actions/artifacts?")) {
      const {
        artifacts: [last],
      } = await prev(path);
      return {
        artifacts: [
          last,
          {
            ...last,
            name,
            id: 52,
            workflow_run: { ...last.workflow_run, id: 15 },
          },
        ],
      };
    }
    if (path === "actions/runs/15")
      return { ...(await prev("actions/runs/11")), id: 15 };
    if (path.startsWith("actions/runs/15/attempts/2/jobs?"))
      return {
        total_count: 1,
        jobs: [
          {
            name: "paris-documents-acceptance / Authenticate, recover and reopen PARIS at the deployed release",
            run_id: 15,
            run_attempt: 2,
            status: "completed",
            conclusion: "failure",
          },
        ],
      };
    throw Error("Should not reuse older proof");
  };
  assert.equal(await hasSuccessfulProductionProof(fingerprint, api), false);
});
test("a newer cancelled or failed proof without an attempt artifact prevents older success being reused", async () => {
  for (const [conclusion, expected] of [
    ["cancelled", false],
    ["failure", false],
    ["skipped", true],
  ]) {
    const prior = proofEvidence();
    const unmarked = {
      ...(await prior("actions/runs/11")),
      id: 16,
      status: "completed",
      conclusion: "failure",
      updated_at: "2026-12-01T05:12:00Z",
    };
    const api = async (path) => {
      if (
        path.startsWith(
          "actions/workflows/release-approved-google-web.yml/runs?",
        )
      ) {
        return { workflow_runs: [unmarked], total_count: 1 };
      }
      if (path.startsWith("actions/runs/16/attempts/2/jobs?")) {
        return {
          total_count: 1,
          jobs: [
            {
              name: "paris-documents-acceptance / Authenticate, recover and reopen PARIS at the deployed release",
              started_at: "2026-12-01T05:10:00Z",
              completed_at: unmarked.updated_at,
              conclusion,
            },
          ],
        };
      }
      return prior(path);
    };
    assert.equal(
      await hasSuccessfulProductionProof(fingerprint, api),
      expected,
    );
  }
});
test("unchanged sources still require proof after a missed or unsuccessful run and shared navigation compares on both owners", async () => {
  const inputs = {
    sha,
    initial: async () => [
      { service: "marketing", commit: old },
      { service: "lms", commit: old },
    ],
    currentBlob: () => sha,
    readPreviousBlob: async () => sha,
    priorProof: async () => false,
  };
  assert.equal(await needsParisProof(inputs), true);
  assert.equal(
    await needsParisProof({
      ...inputs,
      initial: async () => [
        { service: "marketing", commit: sha },
        { service: "lms", commit: sha },
      ],
    }),
    true,
  );
  for (const [owner, file] of [
    ["marketing", "lib/utils/site-urls.ts"],
    ["lms", "lib/auth/post-login-redirect.ts"],
    ["marketing", "lib/routing/lms-host.ts"],
    ["lms", "apps/lms/app/api/auth/signin/route.ts"],
    ["lms", "lib/paris/conversation-overlap.ts"],
    ["lms", "lib/paris/portal-navigation.ts"],
    ["lms", ".github/workflows/registered-apprenticeship-e2e.yml"],
  ]) {
    const hits = [];
    const initial = async () => [{ service: owner, commit: old }];
    const readPreviousBlob = async (_sha, path) => {
      hits.push(path);
      return path === file ? old : sha;
    };
    assert.equal(
      await needsParisProof({
        ...inputs,
        initial,
        readPreviousBlob,
        priorProof: async () => true,
      }),
      true,
    );
    assert.ok(hits.includes(file));
    assert.notEqual(
      sourceFingerprint(sha, () => sha),
      sourceFingerprint(sha, (_s, path) => (path === file ? old : sha)),
    );
  }
});
