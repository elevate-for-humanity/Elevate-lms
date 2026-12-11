import 'server-only';

export type EvaluationStatus =
  | 'PASS'
  | 'FAIL_RETRYABLE'
  | 'FAIL_BLOCKING'
  | 'REQUIRES_HUMAN_REVIEW';

export type EvaluationInput = {
  expectedOutput?: string;
  verificationRule?: string;
  tool: string;
  result?: unknown;
  error?: string | null;
  attempts?: number;
  maxAttempts?: number;
  approvalRequired?: boolean;
  approvedBy?: string | null;
  executionReceipt?: { status?: unknown; executed?: unknown };
  requiresWrite?: boolean;
  toolClassification?: 'read' | 'write';
};

export type EvaluationResult = {
  status: EvaluationStatus;
  reasons: string[];
  evidence: Record<string, unknown>;
};

function hasMeaningfulResult(result: unknown): boolean {
  if (result === null || result === undefined) return false;
  if (typeof result === 'string') return result.trim().length > 0;
  if (Array.isArray(result)) return result.length > 0;
  if (typeof result === 'object') return Object.keys(result as Record<string, unknown>).length > 0;
  return true;
}

function errorLooksRetryable(error: string): boolean {
  const value = error.toLowerCase();
  return [
    'timeout',
    'timed out',
    '429',
    'rate limit',
    'temporarily unavailable',
    '503',
    '502',
    '504',
    'etimedout',
    'econnreset',
    'network',
    'connection reset',
    'circuit open',
  ].some((token) => value.includes(token));
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function hasDurableToolEvidence(tool: string, result: unknown): string | null {
  const record = asRecord(result);
  if (!record) return null;

  if (tool === 'studio.engineering.execute') {
    const release = asRecord(record.release);
    if (
      typeof record.repairId === 'string' && record.repairId.length > 0 &&
      record.status === 'completed' && record.executed === true &&
      typeof release?.sha === 'string' && /^[a-f0-9]{40}$/.test(release.sha) &&
      release.verifiedLive === true && release.exactRuntimeSha === true &&
      release.tests === 'passed' && release.deployments === 'passed' &&
      typeof release.runtimeVerifiedAt === 'string' && Number.isFinite(Date.parse(release.runtimeVerifiedAt))
    ) {
      return 'Owned PARIS repair completed with passing checks and an exact live production release.';
    }
    const branch = asRecord(record.branch);
    const pullRequest = asRecord(record.pull_request ?? record.pullRequest);
    const rawChangedFiles = record.changed_files ?? record.changedFiles;
    const changedFiles = Array.isArray(rawChangedFiles) ? rawChangedFiles : [];
    // Integrity checkpoint (2026-12-10): a shortened or self-asserted
    // branch SHA is not evidence. The branch head must be the full
    // 40-hex commit, must differ from the run's base commit, and the
    // run's own commit receipts must include that exact head.
    const commitShas = Array.isArray(record.commits)
      ? record.commits.map((entry) => {
          const commit = asRecord(entry);
          return typeof entry === 'string' ? entry : typeof commit?.sha === 'string' ? commit.sha : null;
        })
      : [];
    const repositoryEvidence = Boolean(
      changedFiles.length > 0 &&
      typeof branch?.sha === 'string' &&
      /^[a-f0-9]{40}$/.test(branch.sha) &&
      branch.sha !== record.base_sha &&
      commitShas.includes(branch.sha) &&
      (typeof pullRequest?.number === 'number' || typeof pullRequest?.url === 'string'),
    );
    return repositoryEvidence
      ? 'Elevate-owned Studio returned a changed branch and pull request for CI verification.'
      : null;
  }

  if (tool === 'openhands.execute') {
    const github = asRecord(record.github_verification);
    const pullRequests = Array.isArray(github?.pullRequests) ? github.pullRequests : [];
    const verifiedPullRequest = pullRequests.some((item) => {
      const pr = asRecord(item);
      if (!pr || typeof pr.headSha !== 'string' || pr.headSha.length < 7) return false;
      const files = Array.isArray(pr.changedFiles) ? pr.changedFiles : [];
      const checks = Array.isArray(pr.checkRuns) ? pr.checkRuns : [];
      return files.length > 0 && checks.length > 0 &&
        checks.every((item) => {
          const check = asRecord(item);
          return check?.status === 'completed' && check?.conclusion === 'success';
        }) && ['success', 'pending'].includes(String(pr.combinedStatus ?? ''));
    });
    const repositoryEvidence = github?.verified === true && verifiedPullRequest;
    return repositoryEvidence
      ? 'Verified changed pull request and completed successful CI checks were returned.'
      : null;
  }

  if (tool === 'workflows.runTests') {
    const checks = Array.isArray(record.checks) ? record.checks : [];
    const runId = record.workflow_run_id ?? record.workflowRunId ?? record.run_id ?? record.runId;
    const conclusion = String(record.conclusion ?? record.status ?? '').toLowerCase();
    return runId && checks.length > 0 && ['success', 'completed', 'passed'].includes(conclusion)
      ? 'Completed CI run and check evidence was returned.'
      : null;
  }

  if (tool === 'deployments.autopilot') {
    const deploymentId =
      record.deployment_id ?? record.deploymentId ?? record.run_id ?? record.runId;
    const status = String(record.status ?? record.conclusion ?? '').toLowerCase();
    return deploymentId && ['success', 'completed', 'deployed', 'ready'].includes(status)
      ? 'Deployment identifier and terminal deployment status were returned.'
      : null;
  }

  if (tool === 'browser.execute') {
    const failures = Array.isArray(record.failures) ? record.failures : null;
    const hasArtifact = Boolean(
      record.artifact_id ?? record.artifactId ?? record.session_id ?? record.sessionId,
    );
    return hasArtifact && (record.verified === true || record.clean === true || failures !== null)
      ? 'Durable browser verification evidence was returned.'
      : null;
  }

  if (tool === 'quickbooks.status') {
    return typeof record.connected === 'boolean'
      ? 'QuickBooks returned the requested connection state.'
      : null;
  }

  if (tool === 'quickbooks.syncPayroll' || tool === 'quickbooks.syncExpenses') {
    // The current endpoints can return fetched counts without synchronizing
    // payroll runs or persisting expenses. Counts and HTTP success are not
    // receipts for the requested write.
    return record.persisted === true &&
      typeof record.syncRunId === 'string' && record.syncRunId.trim().length > 0 &&
      typeof record.synced === 'number' && Number.isSafeInteger(record.synced) && record.synced >= 0
      ? 'QuickBooks returned a persisted synchronization receipt.'
      : null;
  }

  if (tool === 'system.health') {
    // A platform-state read is verified when it returns a per-service snapshot.
    // An "unknown" or "degraded" overall (for example, unverifiable billing)
    // must not be treated as a failed read: the step asked for current state,
    // and a real snapshot is the evidence. Absent a snapshot there is no proof.
    const services = asRecord(record.services);
    const hasServiceEvidence = Boolean(
      services && Object.keys(services).length > 0 && asRecord(services.database),
    );
    return hasServiceEvidence
      ? 'Platform health returned a per-service state snapshot.'
      : null;
  }

  return 'Tool does not require a specialized evidence contract.';
}

export function evaluateExecution(input: EvaluationInput): EvaluationResult {
  const reasons: string[] = [];
  const attempts = Math.max(0, Number(input.attempts ?? 0));
  const maxAttempts = Math.max(1, Number(input.maxAttempts ?? 1));

  if (input.approvalRequired && !input.approvedBy) {
    reasons.push('This action requires an authorized human approval before final execution.');
    return {
      status: 'REQUIRES_HUMAN_REVIEW',
      reasons,
      evidence: { tool: input.tool, approval_required: true },
    };
  }

  if (input.error) {
    reasons.push(input.error);
    const retryable = errorLooksRetryable(input.error) && attempts < maxAttempts;
    return {
      status: retryable ? 'FAIL_RETRYABLE' : 'FAIL_BLOCKING',
      reasons,
      evidence: { tool: input.tool, attempts, max_attempts: maxAttempts, error: input.error },
    };
  }

  const executionStatus = String(input.executionReceipt?.status ?? '').toLowerCase();
  if (['accepted', 'pending', 'queued', 'running', 'in_progress', 'awaiting_approval'].includes(executionStatus)) {
    return {
      status: 'REQUIRES_HUMAN_REVIEW',
      reasons: ['The execution receipt is not terminal.'],
      evidence: { tool: input.tool, execution_status: executionStatus },
    };
  }
  if ((input.executionReceipt && (input.executionReceipt.executed === false ||
      ['advisory', 'failed', 'blocked', 'canceled', 'cancelled'].includes(executionStatus))) ||
      (input.requiresWrite && (input.toolClassification !== 'write' || input.executionReceipt?.executed !== true ||
        executionStatus !== 'completed'))) {
    return {
      status: 'FAIL_BLOCKING',
      reasons: [input.requiresWrite
        ? 'The requested action has no receipt from a completed registered write. A prerequisite check is not execution.'
        : 'The task did not execute a registered operation. Advisory output is not verification.'],
      evidence: { tool: input.tool, execution_status: executionStatus, executed: input.executionReceipt?.executed ?? null },
    };
  }

  const resultRecord = asRecord(input.result);
  if (resultRecord?.ok === false || resultRecord?.success === false) {
    const structuredError = asRecord(resultRecord.error);
    const message =
      typeof resultRecord.error === 'string' && resultRecord.error.trim()
        ? resultRecord.error
        : typeof structuredError?.message === 'string' && structuredError.message.trim()
          ? structuredError.message
        : typeof resultRecord.message === 'string' && resultRecord.message.trim()
          ? resultRecord.message
          : 'The tool explicitly reported an unsuccessful result.';
    const errorCode = String(structuredError?.code ?? resultRecord.code ?? '');
    const httpStatus = Number(
      structuredError?.statusCode ?? resultRecord.statusCode ?? resultRecord.httpStatus,
    );
    const transientFailure =
      errorLooksRetryable(`${message} ${errorCode}`) ||
      [408, 429, 502, 503, 504].includes(httpStatus);
    return {
      status:
        transientFailure && attempts < maxAttempts
          ? 'FAIL_RETRYABLE'
          : 'FAIL_BLOCKING',
      reasons: [message],
      evidence: { tool: input.tool, attempts, max_attempts: maxAttempts, error: message },
    };
  }

  const reportedStatus = String(resultRecord?.status ?? '').toLowerCase();
  const reportedOverall = String(resultRecord?.overall ?? '').toLowerCase();

  // A platform-state read is a snapshot, not a pass/fail gate. Verify it on
  // real service evidence even when a non-critical service is unverifiable
  // ("unknown") or a warning exists ("degraded"), so the plan can proceed.
  // Genuinely negative states (down/unhealthy/failed) and an uncertain overall
  // with no snapshot still fall through to the blocking checks below.
  if (input.tool === 'system.health') {
    const negative =
      ['failed', 'failure', 'error', 'unavailable', 'down', 'unhealthy'].includes(reportedOverall) ||
      ['failed', 'failure', 'error', 'unavailable', 'down'].includes(reportedStatus);
    const uncertain =
      ['unknown', 'degraded', 'blocked'].includes(reportedOverall) ||
      ['unknown', 'degraded', 'blocked'].includes(reportedStatus);
    if (!negative) {
      const evidence = hasDurableToolEvidence('system.health', input.result);
      if (!uncertain || evidence) {
        if (evidence) reasons.push(evidence);
        if (input.verificationRule) reasons.push(`Verification rule: ${input.verificationRule}`);
        return {
          status: 'PASS',
          reasons,
          evidence: {
            tool: input.tool,
            overall: reportedOverall || 'healthy',
            expected_output: input.expectedOutput ?? null,
            verification_rule: input.verificationRule ?? null,
          },
        };
      }
    }
  }

  if (['failed', 'failure', 'error', 'unavailable', 'unknown', 'degraded', 'blocked', 'down'].includes(reportedStatus) ||
      ['failed', 'failure', 'error', 'unavailable', 'unknown', 'degraded', 'unhealthy', 'down'].includes(reportedOverall)) {
    return {
      status: 'FAIL_BLOCKING',
      reasons: [`The tool reported ${reportedOverall || reportedStatus}; this is not verified success.`],
      evidence: { tool: input.tool, status: reportedStatus, overall: reportedOverall },
    };
  }
  if (['accepted', 'pending', 'queued', 'running', 'processing', 'submitted', 'in_progress', 'awaiting_approval'].includes(reportedStatus)) {
    return {
      status: 'REQUIRES_HUMAN_REVIEW',
      reasons: ['The operation has not returned terminal verification evidence.'],
      evidence: { tool: input.tool, status: reportedStatus },
    };
  }

  if (!hasMeaningfulResult(input.result)) {
    reasons.push('The execution returned no verifiable result.');
    return {
      status: attempts < maxAttempts ? 'FAIL_RETRYABLE' : 'FAIL_BLOCKING',
      reasons,
      evidence: { tool: input.tool, attempts, max_attempts: maxAttempts },
    };
  }

  const evidenceContract = hasDurableToolEvidence(input.tool, input.result);
  if (!evidenceContract) {
    reasons.push(
      `${input.tool} returned a response, but it did not include the required durable evidence. Generic success flags are not verification.`,
    );
    return {
      status: 'FAIL_BLOCKING',
      reasons,
      evidence: {
        tool: input.tool,
        expected_output: input.expectedOutput ?? null,
        verification_rule: input.verificationRule ?? null,
      },
    };
  }

  const requiresEngineeringEvidence =
    input.verificationRule?.toLowerCase().includes('engineering runtime') ?? false;
  if (
    requiresEngineeringEvidence &&
    !['studio.engineering.execute', 'openhands.execute'].includes(input.tool)
  ) {
    reasons.push(
      `Engineering verification requires registered repository-mutation evidence; received ${input.tool}.`,
    );
    return {
      status: 'FAIL_BLOCKING',
      reasons,
      evidence: {
        tool: input.tool,
        expected_tool: 'studio.engineering.execute|openhands.execute',
        verification_rule: input.verificationRule ?? null,
      },
    };
  }

  reasons.push(evidenceContract);
  if (input.verificationRule) reasons.push(`Verification rule: ${input.verificationRule}`);

  return {
    status: 'PASS',
    reasons,
    evidence: {
      tool: input.tool,
      expected_output: input.expectedOutput ?? null,
      verification_rule: input.verificationRule ?? null,
      attempts,
      approved_by: input.approvedBy ?? null,
    },
  };
}
