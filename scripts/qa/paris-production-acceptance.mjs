import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { appendFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const repository = "elevate-for-humanity/Elevate-lms";
export const marketing = "https://www.elevateforhumanity.org";
export const lms = "https://lms.elevateforhumanity.org";
const project = "https://cuxzzpsyufcewtmicszk.supabase.co";
const shaPattern = /^[a-f0-9]{40}$/;
const sharedNavigation = ["lib/utils/site-urls.ts", "lib/routing/lms-host.ts"];
const relevant = [
  ...sharedNavigation,
  ".github/workflows/release-approved-google-web.yml",
  ".github/workflows/registered-apprenticeship-e2e.yml",
  "apps/marketing/middleware.ts",
  "apps/lms/middleware.ts",
  "apps/lms/app/login/page.tsx",
  "apps/lms/app/api/auth/signin/route.ts",
  "apps/lms/app/api/auth/me/route.ts",
  "lib/auth/post-login-redirect.ts",
  "lib/auth/validate-redirect.ts",
  "apps/marketing/app/api/health/route.ts",
  "apps/marketing/app/api/version/route.ts",
  "apps/lms/app/api/health/route.ts",
  "apps/lms/app/api/version/route.ts",
  "apps/lms/app/api/ai-chat/route.ts",
  "apps/lms/app/api/ai-chat/documents/route.ts",
  "apps/lms/app/account/ai-team/page.tsx",
  "apps/marketing/app/account/ai-team/page.tsx",
  "components/paris/ParisChat.tsx",
  "components/paris/ParisDocuments.tsx",
  "components/paris/useParisReplyRecovery.ts",
  "lib/paris/conversation-documents.ts",
  "lib/paris/conversation-memory.ts",
  "lib/paris/conversation-overlap.ts",
  "lib/paris/portal-navigation.ts",
  "lib/paris/conversation-storage-keys.mjs",
  "lib/paris/document-route.ts",
  "lib/paris/conversation-subject.ts",
  "supabase/migrations/20261207100023_paris_chat_document_namespace_server_only.sql",
  "scripts/qa/paris-production-acceptance.mjs",
  "scripts/qa/paris-workspace-fixture.mjs",
  "tests/browser/paris-production-workspace.mjs",
];

function requireFact(value, code) {
  if (!value) throw Error(code);
}
async function health(origin, request) {
  const response = await request(origin + "/api/health", {
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(12_000),
  });
  requireFact(response.ok, "PARIS_RELEASE_HEALTH_UNAVAILABLE");
  const value = await response.json();
  requireFact(
    value.ready === true &&
      value.healthy === true &&
      value.dependencies?.supabase?.ok === true &&
      value.service === (origin === lms ? "lms" : "marketing") &&
      shaPattern.test(value.commit),
    "PARIS_RELEASE_HEALTH_INVALID",
  );
  return {
    service: value.service,
    commit: value.commit,
    revision: value.revision,
  };
}

export async function verifyServingPair(sha, request = fetch) {
  requireFact(shaPattern.test(sha), "PARIS_RELEASE_SHA_INVALID");
  const pair = await Promise.all(
    [marketing, lms].map(async (origin) => {
      const [probe, versionResponse] = await Promise.all([
        health(origin, request),
        request(origin + "/api/version", {
          redirect: "error",
          cache: "no-store",
          signal: AbortSignal.timeout(12_000),
        }),
      ]);
      requireFact(versionResponse.ok, "PARIS_RELEASE_VERSION_UNAVAILABLE");
      const version = await versionResponse.json();
      requireFact(
        version.service === probe.service && version.commitSha === sha,
        "PARIS_RELEASE_VERSION_MISMATCH",
      );
      return probe;
    }),
  );
  requireFact(
    pair.every(
      (service) =>
        service.commit === sha &&
        typeof service.revision === "string" &&
        service.revision.length > 0,
    ),
    "PARIS_RELEASE_PAIR_MISMATCH",
  );
  return pair;
}

export function verifySyntheticLearner({
  authUser,
  sessionUser,
  expectedEmail,
  projectUrl,
}) {
  requireFact(
    projectUrl?.replace(/\/$/, "") === project &&
      typeof expectedEmail === "string" &&
      expectedEmail.trim(),
    "PARIS_QA_IDENTITY_CONFIGURATION_INVALID",
  );
  const email = expectedEmail.trim().toLowerCase(),
    metadata = authUser?.app_metadata;
  requireFact(
    typeof authUser?.id === "string" &&
      /^[a-f0-9-]{36}$/.test(authUser.id) &&
      authUser.id === sessionUser?.id &&
      authUser.email?.trim().toLowerCase() === email &&
      sessionUser.email?.trim().toLowerCase() === email &&
      metadata?.qa_e2e === true &&
      ["student", "learner"].includes(metadata.role) &&
      ((typeof metadata.qa_run_id === "string" &&
        metadata.qa_run_id.trim().length > 0) ||
        (Number.isSafeInteger(metadata.qa_run_id) && metadata.qa_run_id > 0)),
    "PARIS_QA_LEARNER_ATTESTATION_FAILED",
  );
}

function blobAt(commit, path) {
  return execFileSync("git", ["rev-parse", "--verify", commit + ":" + path], {
    encoding: "utf8",
  }).trim();
}

export function sourceFingerprint(sha, blob = blobAt) {
  requireFact(shaPattern.test(sha), "PARIS_RELEASE_SHA_INVALID");
  const files = relevant.map((path) => {
    const hash = blob(sha, path);
    requireFact(shaPattern.test(hash), "PARIS_RELEASE_BLOB_INVALID");
    return [path, hash];
  });
  return createHash("sha256").update(JSON.stringify(files)).digest("hex");
}

const proofJob =
  "Authenticate, recover and reopen PARIS at the deployed release";
const parentPaths = new Set([
  ".github/workflows/release-approved-google-web.yml",
  ".github/workflows/registered-apprenticeship-e2e.yml",
]);
const publishAttempt = "Record this production verification attempt";
const retainResult = "Retain the credential-free exact-commit PARIS receipt";

function proofJobFor(path) {
  return path.endsWith("release-approved-google-web.yml")
    ? "paris-documents-acceptance / " + proofJob
    : proofJob;
}

async function matchingJobs(api, run, name) {
  const matches = [];
  let seen = 0;
  for (let page = 1; ; page++) {
    const batch = await api(
      "actions/runs/" +
        run.id +
        "/attempts/" +
        run.run_attempt +
        "/jobs?per_page=100&page=" +
        page,
    );
    requireFact(
      Array.isArray(batch.jobs) && Number.isSafeInteger(batch.total_count),
      "PARIS_PROOF_JOB_INVENTORY_INVALID",
    );
    matches.push(...batch.jobs.filter((job) => job.name === name));
    seen += batch.jobs.length;
    if (seen >= batch.total_count) return matches;
    requireFact(batch.jobs.length === 100, "PARIS_PROOF_JOB_INVENTORY_INVALID");
  }
}

async function hasLaterUnprovenAttempt(
  api,
  completed,
  acceptedRun,
  currentRun,
) {
  // A job can be cancelled before its attempt artifact exists. GitHub permits
  // reruns for 30 days, so include earlier-created workflows updated after proof.
  const since = new Date(completed - 31 * 86_400_000).toISOString();
  for (const path of parentPaths) {
    const workflow = path.split("/").at(-1);
    let seen = 0;
    for (let page = 1; ; page++) {
      const params = new URLSearchParams({
        branch: "main",
        event: "workflow_dispatch",
        created: ">=" + since,
        per_page: "100",
        page: String(page),
      });
      const batch = await api(
        "actions/workflows/" + workflow + "/runs?" + params,
      );
      requireFact(
        Array.isArray(batch.workflow_runs) &&
          Number.isSafeInteger(batch.total_count),
        "PARIS_PROOF_RUN_INVENTORY_INVALID",
      );
      // Filtered Actions inventories have a 1,000-run ceiling. Fresh proof is safe when the horizon cannot be inspected.
      if (batch.total_count > 1000) return true;
      for (const run of batch.workflow_runs) {
        if (
          run.id === acceptedRun ||
          run.id === currentRun ||
          run.conclusion === "success" ||
          run.path?.split("@")[0] !== path ||
          run.head_branch !== "main" ||
          run.event !== "workflow_dispatch" ||
          run.head_repository?.full_name !== repository ||
          Date.parse(run.updated_at) <= completed
        )
          continue;
        const jobs = await matchingJobs(api, run, proofJobFor(path));
        if (
          jobs.some(
            (job) =>
              job.conclusion !== "skipped" &&
              job.conclusion !== "success" &&
              Date.parse(
                job.completed_at || job.started_at || run.updated_at,
              ) >= completed,
          )
        )
          return true;
      }
      seen += batch.workflow_runs.length;
      if (seen >= batch.total_count) break;
      requireFact(
        batch.workflow_runs.length === 100,
        "PARIS_PROOF_RUN_INVENTORY_INVALID",
      );
    }
  }
  return false;
}

export async function hasSuccessfulProductionProof(
  fingerprint,
  api,
  currentRun,
) {
  requireFact(
    /^[a-f0-9]{64}$/.test(fingerprint),
    "PARIS_SOURCE_FINGERPRINT_INVALID",
  );
  const name = "paris-production-attempt-" + fingerprint;
  const records = await api("actions/artifacts?name=" + name + "&per_page=100");
  requireFact(
    Array.isArray(records.artifacts),
    "PARIS_PROOF_INVENTORY_INVALID",
  );
  const candidates = records.artifacts
    .filter(
      (a) =>
        a.name === name &&
        a.workflow_run?.head_branch === "main" &&
        a.workflow_run.head_repository_id === a.workflow_run.repository_id &&
        Number.isSafeInteger(a.workflow_run.id) &&
        Number.isSafeInteger(a.id),
    )
    .sort((a, b) => b.id - a.id);
  for (const a of candidates) {
    const ref = a.workflow_run,
      run = await api("actions/runs/" + ref.id);
    if (
      !parentPaths.has(run.path?.split("@")[0]) ||
      run.event !== "workflow_dispatch" ||
      run.head_branch !== "main" ||
      run.id !== ref.id ||
      run.head_sha !== ref.head_sha ||
      run.head_repository?.full_name !== repository
    )
      continue;
    // Always use the latest trusted attempt. A failed, expired or incomplete attempt
    // cannot be replaced by an older success for the same source.
    if (
      a.expired ||
      !["completed", "in_progress"].includes(run.status) ||
      !Number.isSafeInteger(run.run_attempt) ||
      run.run_attempt < 1
    )
      return false;
    const matches = await matchingJobs(
      api,
      run,
      proofJobFor(run.path.split("@")[0]),
    );
    if (matches.length !== 1) return false;
    const job = matches[0],
      steps = job.steps ?? [];
    const started = Date.parse(job.started_at),
      completed = Date.parse(job.completed_at),
      created = Date.parse(a.created_at);
    const valid =
      job.run_id === run.id &&
      job.run_attempt === run.run_attempt &&
      job.status === "completed" &&
      job.conclusion === "success" &&
      created >= started &&
      created <= completed &&
      [
        publishAttempt,
        "Verify QA identity, owned reply recovery and immutable document reopening",
        retainResult,
      ].every((name) =>
        steps.some((s) => s.name === name && s.conclusion === "success"),
      );
    return (
      valid &&
      !(await hasLaterUnprovenAttempt(api, completed, run.id, currentRun))
    );
  }
  return false;
}

export async function needsParisProof({
  sha,
  initial,
  readPreviousBlob,
  currentBlob,
  priorProof,
}) {
  requireFact(shaPattern.test(sha), "PARIS_RELEASE_SHA_INVALID");
  // A controller can overtake earlier commits. Compare both previously serving trees
  // with this release, not just the final PR merge commit.
  const before = await initial();
  for (const source of before) {
    requireFact(shaPattern.test(source.commit), "PARIS_RELEASE_BASE_MISSING");
    if (source.commit === sha) continue;
    const paths =
      source.service === "marketing"
        ? relevant.filter(
            (p) =>
              p.startsWith("apps/marketing") || sharedNavigation.includes(p),
          )
        : relevant.filter((p) => !p.startsWith("apps/marketing"));
    for (const path of paths) {
      if ((await readPreviousBlob(source.commit, path)) !== currentBlob(path))
        return true;
    }
  }
  return !(await priorProof());
}

async function classify(env) {
  const sha = env.GITHUB_SHA;
  requireFact(
    env.GITHUB_REPOSITORY === repository &&
      env.GITHUB_REF === "refs/heads/main" &&
      env.GH_TOKEN,
    "PARIS_RELEASE_SOURCE_INVALID",
  );
  async function github(path) {
    const r = await fetch(
      "https://api.github.com/repos/" + repository + "/" + path,
      {
        redirect: "error",
        headers: {
          Authorization: "Bearer " + env.GH_TOKEN,
          Accept: "application/vnd.github+json",
        },
        signal: AbortSignal.timeout(12_000),
      },
    );
    requireFact(r.ok, "PARIS_PROOF_READ_UNAVAILABLE");
    return r.json();
  }
  const required = await needsParisProof({
    sha,
    initial: () =>
      Promise.all([marketing, lms].map((origin) => health(origin, fetch))),
    currentBlob: (path) => blobAt(sha, path),
    priorProof: () =>
      hasSuccessfulProductionProof(
        sourceFingerprint(sha),
        github,
        Number(env.GITHUB_RUN_ID),
      ),
    readPreviousBlob: async (commit, path) => {
      const r = await fetch(
        "https://api.github.com/repos/" +
          repository +
          "/contents/" +
          path +
          "?ref=" +
          commit,
        {
          redirect: "error",
          headers: {
            Authorization: "Bearer " + env.GH_TOKEN,
            Accept: "application/vnd.github.object+json",
          },
          signal: AbortSignal.timeout(12_000),
        },
      );
      if (r.status === 404) return null;
      requireFact(r.ok, "PARIS_RELEASE_DIFF_UNAVAILABLE");
      const old = await r.json();
      requireFact(
        old.type === "file" && shaPattern.test(old.sha),
        "PARIS_RELEASE_BLOB_INVALID",
      );
      return old.sha;
    },
  });
  appendFileSync(env.GITHUB_OUTPUT, "required=" + required + "\n");
}

export function writeReceipt(path, receipt) {
  writeFileSync(path, JSON.stringify(receipt, null, 2) + "\n", { mode: 0o600 });
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    if (process.argv[2] === "scope") await classify(process.env);
    else if (process.argv[2] === "identify") {
      const sha = process.env.GITHUB_SHA,
        fingerprint = sourceFingerprint(sha);
      writeReceipt("paris-production-attempt.json", {
        sha,
        fingerprint,
        runId: process.env.GITHUB_RUN_ID,
        attempt: process.env.GITHUB_RUN_ATTEMPT,
      });
      appendFileSync(
        process.env.GITHUB_OUTPUT,
        "fingerprint=" + fingerprint + "\n",
      );
    } else throw Error("PARIS_ACCEPTANCE_COMMAND_INVALID");
  } catch (e) {
    console.error(
      e?.message?.startsWith("PARIS_")
        ? e.message
        : "PARIS_ACCEPTANCE_SCOPE_UNAVAILABLE",
    );
    process.exitCode = 1;
  }
}
