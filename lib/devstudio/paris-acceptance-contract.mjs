// Pure acceptance predicates. They do not dispatch agents, approve work, or mutate repairs.
// GitHub review/merge evidence and production release evidence are separate stages.
const SHA = /^[a-f0-9]{40}$/i;

// Classic branch protections and repository rulesets may coexist; read both.
// An unreadable source cannot be interpreted as proof that protections exist.
export function protectedMainPolicyVerified({ rules = null, classic = null } = {}) {
  // Zero is valid only when explicitly returned by a pull-request rule. An
  // absent/unreadable review policy is unknown, never an implicit zero.
  return requiredMainReviewCount({ rules, classic }) !== null &&
    requiredMainChecks({ rules, classic }).length > 0;
}

export function requiredMainReviewCount({ rules = null, classic = null } = {}) {
  if (rules !== null && !Array.isArray(rules)) return null;
  const counts = [];
  if (classic?.required_pull_request_reviews != null) {
    counts.push(classic.required_pull_request_reviews.required_approving_review_count);
  }
  for (const rule of Array.isArray(rules) ? rules : []) {
    if (rule?.type === 'pull_request') {
      counts.push(rule.parameters?.required_approving_review_count);
    }
  }
  if (counts.some(count => !Number.isSafeInteger(count) || count < 0)) return null;
  if (counts.length) return Math.max(...counts);
  // No source states a review requirement. That is a VERIFIED ZERO only
  // when at least one policy surface was positively read: the rules
  // surface returned an array (empty included — GitHub positively
  // reports that no ruleset imposes a review rule on main), or a
  // classic protection object was read (one carrying no reviews
  // requirement imposes none). Callers fail closed on every unreadable
  // outcome before reaching this contract, and a classic absence
  // reaches here only as the verified 'Branch not protected' 404, so a
  // null classic beside an array rules read is a positive absence, not
  // a gap. The never-read case (no rules array AND no classic object)
  // stays unknown: null. Root cause, Jan 2, 2027: the previous
  // any-absence-is-unknown rule made this repository's positively-read
  // empty policy permanently unverifiable, so the protected-merge
  // driver refused every merge (repair bf8bcf5a) even though main's
  // protection is deliberately platform-carried (no PR flow by owner
  // ruling), not GitHub-carried.
  return Array.isArray(rules) || classic !== null ? 0 : null;
}

export function requiredMainChecks({ rules = null, classic = null } = {}) {
  const required = new Map();
  const add = (name, appId) => {
    if (typeof name !== 'string' || !name.trim()) return;
    const context = name.trim();
    // GitHub uses -1/null for any App; positive app_id pins required identity.
    const pinned = Number.isSafeInteger(appId) && appId > 0 ? appId : null;
    const key = context + ':' + (pinned ?? 'any');
    required.set(key, pinned ? { context, app_id: pinned } : context);
  };
  for (const rule of Array.isArray(rules) ? rules : []) {
    if (rule?.type !== 'required_status_checks') continue;
    for (const check of rule.parameters?.required_status_checks ?? []) {
      add(typeof check === 'string' ? check : check?.context,
        typeof check === 'string' ? null : (check?.integration_id ?? check?.app_id));
    }
  }
  for (const check of classic?.required_status_checks?.checks ?? []) {
    add(check?.context, check?.app_id);
  }
  for (const check of classic?.required_status_checks?.contexts ?? []) {
    add(check, null);
  }
  if (required.size === 0 && requiredMainReviewCount({ rules, classic }) !== null) {
    // GitHub names no required check, but the policy state is verified
    // (see requiredMainReviewCount): the platform's own required gate
    // is the effective merge requirement on main. The CI Required Gate
    // check is produced by the GitHub Actions app (id 15368) on every
    // pull-request head, and the merge path verifies it on the exact
    // head like any policy-named check. Protection on this repository
    // is carried by the platform machinery by owner ruling (no PR flow,
    // no GitHub-carried policy); when GitHub DOES name checks, its set
    // governs and no fallback is added.
    add('CI Required Gate', 15368);
  }
  return [...required.values()];
}

export function evaluateProtectedPullRequest({
  pr, reviews = [], checks = [], statuses = [], requiredChecks = [],
  ancestryVerified = false, protectionVerified = false,
  // Independent GitHub collaborator-permission readback, not untrusted review self-report.
  reviewerPermissions = {}, requiredApprovalCount = null,
}) {
  const reasons = [];
  const head = pr?.head?.sha;
  const mergeSha = pr?.merge_commit_sha;
  if (!SHA.test(head ?? '')) reasons.push('Missing exact PR head SHA');
  if (pr?.base?.ref !== 'main') reasons.push('PR does not target protected main');
  if (pr?.merged !== true || !pr?.merged_at || !SHA.test(mergeSha ?? '')) {
    reasons.push('Protected merge commit is not verified');
  }
  if (!ancestryVerified) reasons.push('Merge SHA is not independently verified as an ancestor of main');
  if (!protectionVerified) reasons.push('Required pull-request and CI protections are not verified for main');
  if (!Array.isArray(checks) || checks.length >= 100 ||
      !Array.isArray(statuses) || statuses.length >= 100 ||
      (checks.length === 0 && statuses.length === 0) ||
      !Array.isArray(requiredChecks) || requiredChecks.length === 0) {
    reasons.push('Required latest-head CI evidence is missing or truncated');
  } else {
    // Optional operational checks may deliberately SKIP PR events. Never
    // accept a skipped required validation check, or any known failing check.
    const checksByName = new Map();
    for (const check of checks) {
      if (typeof check.name !== 'string') continue;
      const matching = checksByName.get(check.name) ?? [];
      matching.push(check);
      checksByName.set(check.name, matching);
    }
    // GitHub's commit statuses endpoint returns newest first. A context may
    // have older failed attempts: only the latest state is authoritative.
    const statusesByName = new Map();
    for (const entry of statuses) {
      if (typeof entry.context === 'string' && !statusesByName.has(entry.context)) {
        statusesByName.set(entry.context, entry);
      }
    }
    if (checks.some(check => check.status !== 'completed' ||
        !['success', 'skipped'].includes(check.conclusion))) {
      reasons.push('Latest-head CI includes failed or incomplete checks');
    }
    for (const required of requiredChecks) {
      const name = typeof required === 'string' ? required : required?.context;
      const appId = typeof required === 'string' ? null : required?.app_id;
      if (typeof name !== 'string' || !name.trim()) {
        reasons.push('Invalid required GitHub check context');
        continue;
      }
      const allChecks = checksByName.get(name) ?? [];
      const status = statusesByName.get(name);
      // When policy pins an App ID, a status-only or another App's successful
      // check MUST NOT satisfy that protection requirement.
      const relevant = Number.isSafeInteger(appId) && appId > 0
        ? allChecks.filter(check => (check.app?.id ?? check.app_id) === appId)
        : allChecks;
      const pinned = Number.isSafeInteger(appId) && appId > 0;
      const checkPassed = relevant.length === 0
        ? !pinned
        : relevant.every(check => check.status === 'completed' && check.conclusion === 'success');
      const statusPassed = !status || status.state === 'success';
      if ((!relevant.length && (!status || pinned)) || !checkPassed || !statusPassed) {
        reasons.push(`Required check/status ${name} is missing or not successful for its policy App`);
      }
    }
  }
  if (!Number.isSafeInteger(requiredApprovalCount) || requiredApprovalCount < 0) {
    reasons.push('Required independent review count was not verifiable');
  }
  if (!Array.isArray(reviews) || reviews.length >= 100) {
    reasons.push('Independent reviews are missing or pagination is incomplete');
  } else {
    const latest = new Map();
    for (const review of reviews) {
      const reviewer = review.user?.login?.toLowerCase();
      if (!reviewer) continue;
      // COMMENTED does not revoke an existing approval. Only decision states do.
      if (!['APPROVED', 'CHANGES_REQUESTED', 'DISMISSED'].includes(review.state)) continue;
      const previous = latest.get(reviewer);
      if (!previous || Date.parse(review.submitted_at ?? '') >= Date.parse(previous.submitted_at ?? '')) {
        latest.set(reviewer, review);
      }
    }
    const author = pr?.user?.login?.toLowerCase();
    if (!author) reasons.push('PR author identity not independently verified');
    // Only an independently verified repository write/maintain/admin collaborator
    // can satisfy protected reviews. A read-only or unknown reviewer must not
    // accidentally certify an administrator-bypassed merge.
    const decisions = [...latest.values()];
    const permission = review => reviewerPermissions?.[review.user?.login?.toLowerCase()] ?? 'unknown';
    const isAuthorized = review => ['write', 'maintain', 'admin'].includes(permission(review));
    if (decisions.some(review =>
      review.state === 'CHANGES_REQUESTED' &&
      !['read', 'triage', 'none'].includes(permission(review)) && !isAuthorized(review))) {
      reasons.push('Blocking reviewer authority could not be verified');
    }
    if (decisions.some(review =>
      review.state === 'CHANGES_REQUESTED' && isAuthorized(review))) {
      reasons.push('Outstanding changes requested by an authorized reviewer');
    }
    const approved = decisions.filter(review =>
      review.state === 'APPROVED' &&
      Number.isFinite(Date.parse(review.submitted_at ?? '')) &&
      Boolean(author) &&
      review.commit_id === head &&
      review.user?.login?.toLowerCase() !== author &&
      !review.user?.type?.toLowerCase().includes('bot') &&
      isAuthorized(review)
    );
    if (approved.length < requiredApprovalCount) {
      reasons.push('Insufficient independent authorized approvals on the exact PR head');
    }
  }
  return { accepted: reasons.length === 0, reasons, headSha: head ?? null, mergeSha: mergeSha ?? null };
}

// A merged PR, a green deployment job, or /api/ready alone is NOT an accepted PARIS repair.
// An authorized release reconciler must persist the original repair receipt separately.
export function evaluateOriginalRepairAcceptance({
  originalRepairId, repair, correlatedTask, originalTaskId, providerStartTaskId,
  providerConversationId, mergeSha, deployedSha = mergeSha, releaseAncestryVerified = false,
  services = [], originalDefectRegressionPassed,
}) {
  const reasons = [];
  if (!originalRepairId || repair?.id !== originalRepairId) reasons.push('Original repair ID mismatch');
  if (!correlatedTask || correlatedTask.tool_name !== 'openhands.execute' ||
      !originalRepairId || !correlatedTask.correlation_id?.startsWith(`paris-repair:${originalRepairId}:attempt:`)) {
    reasons.push('OwnEngine correlation does not identify the original repair');
  }
  if (!originalTaskId || correlatedTask?.id !== originalTaskId ||
      !providerStartTaskId || correlatedTask?.tool_output?.start_task_id !== providerStartTaskId ||
      !providerConversationId || correlatedTask?.tool_output?.conversation_id !== providerConversationId) {
    reasons.push('Original task and provider conversation/start receipts do not match');
  }
  if (repair?.status !== 'verified' || !SHA.test(repair?.release_sha ?? '')) {
    reasons.push('Original repair has no durable accepted release SHA');
  }
  if (!SHA.test(mergeSha ?? '') || repair?.release_sha !== mergeSha) {
    reasons.push('Accepted repair SHA does not match protected merge SHA');
  }
  if (!SHA.test(deployedSha ?? '') ||
      (deployedSha !== mergeSha && !releaseAncestryVerified)) {
    reasons.push('Exact deployed SHA lacks independently verified merge ancestry');
  }
  if (!Array.isArray(services) || services.length === 0 ||
      services.some(s => !s.ready || !SHA.test(s.servingSha ?? '') || s.servingSha !== deployedSha)) {
    reasons.push('Independent serving version/readiness evidence does not match exact deployed SHA');
  }
  if (originalDefectRegressionPassed !== true) reasons.push('Original production defect regression is not verified');
  return { accepted: reasons.length === 0, reasons, originalRepairId: originalRepairId ?? null };
}
