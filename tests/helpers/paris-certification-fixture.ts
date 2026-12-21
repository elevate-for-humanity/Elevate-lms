import { evidenceCheckpoint } from '@/lib/ai/runtime/completion-evidence-checkpoint.mjs';

const repository = 'elevate-for-humanity/Elevate-lms';
const defaultSha = 'a'.repeat(40);
const checkedAt = '2026-12-13T12:00:00.000Z';
const acceptanceSuites = [
  {
    workflow: 'e2e-desktop-chrome.yml', runId: 701,
    names: [
      'E2E desktop-chrome',
      ...[1, 2, 3, 4].map(n => `E2E desktop-chrome shard ${n}/4`),
      'E2E apprenticeship authenticated',
      'Public Host Shop navigation and application (five devices)',
      'Email device browsers',
    ],
  },
  { workflow: 'accessibility-monitor.yml', runId: 702, names: ['Production WCAG 2.2 Regression'] },
];

/** Synthetic records only. Every call returns independent proof objects so a
 * negative test can remove one requirement without affecting another test. */
export function releaseAcceptanceFixture(sha = defaultSha) {
  return acceptanceSuites.map((suite, index) => ({
    workflow: suite.workflow, sha, runId: suite.runId, attempt: 1,
    jobIds: suite.names.map((_, job) => 710 + index * 100 + job),
  }));
}

/** Exercise the real acceptance reader with exact repository, source, attempt,
 * and named-job inventories; unrelated network requests are not accepted. */
export function releaseAcceptanceResponse(url: string, sha = defaultSha): Response | null {
  const parsed = new URL(url);
  if (parsed.origin !== 'https://api.github.com') return null;
  for (const [index, suite] of acceptanceSuites.entries()) {
    const base = `/repos/${repository}/actions`;
    if (parsed.pathname === `${base}/workflows/${suite.workflow}/runs` &&
        parsed.searchParams.get('branch') === 'main' && parsed.searchParams.get('head_sha') === sha &&
        parsed.searchParams.get('per_page') === '100') {
      return Response.json({ total_count: 1, workflow_runs: [{
        id: suite.runId, run_attempt: 1, head_repository: { full_name: repository },
        head_branch: 'main', head_sha: sha, path: `.github/workflows/${suite.workflow}`,
        event: 'workflow_dispatch', status: 'completed', conclusion: 'success',
      }] });
    }
    if (parsed.pathname === `${base}/runs/${suite.runId}/attempts/1/jobs` &&
        parsed.searchParams.get('per_page') === '100') {
      return Response.json({ total_count: suite.names.length, jobs: suite.names.map((name, job) => ({
        id: 710 + index * 100 + job, name, run_id: suite.runId, head_sha: sha,
        status: 'completed', conclusion: 'success',
      })) });
    }
  }
  return null;
}

export function certifiedVerificationFixture({
  releaseSha = defaultSha, sourceSha = 'b'.repeat(40), acceptedSha = releaseSha,
  prNumber = 3210, protectedMerge = false, course = false,
}: {
  releaseSha?: string; sourceSha?: string; acceptedSha?: string;
  prNumber?: number; protectedMerge?: boolean; course?: boolean;
} = {}) {
  const components = ['admin', 'lms', 'marketing', ...(protectedMerge ? ['store'] : [])];
  const origins = ['admin', 'app', 'www', ...(protectedMerge ? ['store'] : [])];
  const ciEvidence = { runId: 42, sha: acceptedSha, workflow: 'ci.yml', conclusion: 'success' };
  const evidence = {
    complete: true, checkedAt, sourceCommitSha: sourceSha,
    pullRequest: { number: prNumber, mergeCommitSha: releaseSha, via: 'pull-request' },
    ciRun: ciEvidence, productionCommit: acceptedSha,
    liveVerification: course
      ? { kind: 'course-execution', passed: true, state: 'passed' }
      : { kind: 'runtime-verification', passed: true, verifiedAt: checkedAt },
  };
  return {
    tests: 'passed', deployments: 'passed', exactRuntimeSha: true,
    acceptedReleaseSha: acceptedSha, runtimeVerifiedAt: checkedAt,
    runtimeOrigins: origins.map(host => ({
      origin: `https://${host}.elevateforhumanity.org`, commit: acceptedSha, verified: true,
    })),
    symptom: 'Independent regression tests and exact production runtime verified.',
    pullRequest: { number: prNumber, headSha: sourceSha },
    protectedMergeResult: { merged: true, prNumber, headSha: sourceSha, mergeCommitSha: releaseSha },
    ciEvidence,
    completionEvidence: { ...evidence, checkpoint: evidenceCheckpoint(evidence) },
    releaseAcceptance: releaseAcceptanceFixture(acceptedSha),
    webDeploymentEvidence: {
      sha: acceptedSha, parentRunId: 55, productionJobIds: [100, 101, 102, 103, 104],
      components: components.map((component, index) => ({
        component, jobIds: [200, 201, 202, 203].map(id => id + index * 10),
      })),
    },
    ...(protectedMerge ? { protectedMerge: true } : {}),
    ...(course ? { courseExecution: { state: 'passed' } } : {}),
    ...(acceptedSha !== releaseSha ? { releaseReconciliation: {
      state: 'validated-newer-target', currentMainSha: acceptedSha,
      immutableReleaseSha: releaseSha, independentlyValidated: true,
    } } : {}),
  };
}
