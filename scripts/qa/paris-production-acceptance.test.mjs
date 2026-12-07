import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  verifySyntheticLearner,
  verifyServingPair,
  needsParisProof,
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
  assert.match(qa, /PRODUCTION_E2E_LEARNER_EMAIL/);
  assert.match(qa, /production-acceptance.mjs verify/);
  assert.doesNotMatch(
    qa,
    /SUPABASE_SERVICE_ROLE|--trace|playwright-report\/|storageState\.json/,
  );
});
