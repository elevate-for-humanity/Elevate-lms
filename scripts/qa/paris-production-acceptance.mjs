import { execFileSync } from "node:child_process";
import { appendFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const repository = "elevate-for-humanity/Elevate-lms";
export const marketing = "https://www.elevateforhumanity.org";
export const lms = "https://lms.elevateforhumanity.org";
const project = "https://cuxzzpsyufcewtmicszk.supabase.co";
const shaPattern = /^[a-f0-9]{40}$/;
const relevant = [
  "apps/lms/app/api/ai-chat/route.ts",
  "apps/lms/app/api/ai-chat/documents/route.ts",
  "apps/lms/app/account/ai-team/page.tsx",
  "apps/marketing/app/account/ai-team/page.tsx",
  "components/paris/ParisChat.tsx",
  "components/paris/ParisDocuments.tsx",
  "components/paris/useParisReplyRecovery.ts",
  "lib/paris/conversation-documents.ts",
  "lib/paris/conversation-memory.ts",
  "lib/paris/document-route.ts",
  "lib/paris/conversation-subject.ts",
  "supabase/migrations/20261207100023_paris_chat_document_namespace_server_only.sql",
  "scripts/qa/paris-production-acceptance.mjs",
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

export async function needsParisProof({
  sha,
  initial,
  readPreviousBlob,
  currentBlob,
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
        ? relevant.filter((p) => p.startsWith("apps/marketing"))
        : relevant.filter((p) => !p.startsWith("apps/marketing"));
    for (const path of paths) {
      if ((await readPreviousBlob(source.commit, path)) !== currentBlob(path))
        return true;
    }
  }
  return false;
}

async function classify(env) {
  const sha = env.GITHUB_SHA;
  requireFact(
    env.GITHUB_REPOSITORY === repository &&
      env.GITHUB_REF === "refs/heads/main" &&
      env.GH_TOKEN,
    "PARIS_RELEASE_SOURCE_INVALID",
  );
  const required = await needsParisProof({
    sha,
    initial: () =>
      Promise.all([marketing, lms].map((origin) => health(origin, fetch))),
    currentBlob: (path) =>
      execFileSync("git", ["rev-parse", "--verify", sha + ":" + path], {
        encoding: "utf8",
      }).trim(),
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
    if (process.argv[2] !== "scope")
      throw Error("PARIS_ACCEPTANCE_COMMAND_INVALID");
    await classify(process.env);
  } catch (e) {
    console.error(
      e?.message?.startsWith("PARIS_")
        ? e.message
        : "PARIS_ACCEPTANCE_SCOPE_UNAVAILABLE",
    );
    process.exitCode = 1;
  }
}
