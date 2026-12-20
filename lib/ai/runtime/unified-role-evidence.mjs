// Evidence for the whole unified team, rather than only the last producer.
// Health probes are deliberately a separate kind of evidence; they never attest a repair.
const record = value => value && typeof value === 'object' && !Array.isArray(value);
const roleIdentity = { repair: 'PARIS', check: 'ELLIE', produce: 'LIZZY', verify: 'ZORA' };
export function unifiedRoleEvidence(prior, taskId) {
  const {repair, check, produce} = prior ?? {};
  const reasons = [];
  const health = repair?.engine === 'paris-queue-inspection' || check?.engine === 'ellie-queue-check' || produce?.tool === 'unified.health';
  if (!record(repair) || repair.agent !== roleIdentity.repair || repair.error ||
      (health ? repair.engine !== 'paris-queue-inspection' || repair.taskId !== taskId ||
        typeof repair.nonce !== 'string' || !repair.nonce || !Number.isInteger(repair.attempt) || repair.attempt < 1
        : repair.engine !== 'paris-canonical-runtime' || repair.status !== 'completed' ||
          repair.ok !== true || repair.executed !== true || !repair.tool ||
          repair.tool === 'studio.engineering.execute' || repair.payload?.repairId)) {
    reasons.push('UNIFIED_PARIS_NOT_COMPLETE');
  }
  if (!record(check) || check.agent !== roleIdentity.check || check.error ||
      (health ? check.engine !== 'ellie-queue-check' || check.taskId !== taskId ||
        check.nonce !== repair?.nonce || check.attempt !== repair?.attempt || !check.checkedAt
        : check.engine !== 'ellie-student-records' || check.studentFound !== true ||
          !Array.isArray(check.enrollments) || !Array.isArray(check.applications))) {
    reasons.push('UNIFIED_ELLIE_NOT_COMPLETE');
  }
  if (!record(produce) || produce.agent !== roleIdentity.produce || produce.engine !== 'lizzy-engine-v1' ||
      produce.status !== 'completed' || produce.outcome !== 'completed' || produce.error ||
      produce.result?.ok !== true || produce.result?.executed !== true || produce.toolOutput == null ||
      (health && produce.tool !== 'unified.health')) {
    reasons.push('UNIFIED_LIZZY_NOT_COMPLETE');
  }
  return {kind: health ? 'health' : 'work', reasons};
}

export function unifiedStoredEvidence(consolidated, taskId) {
  const contributions = consolidated?.contributions;
  if (consolidated?.taskId !== taskId || !record(contributions)) return null;
  for (const role of Object.keys(roleIdentity)) {
    const entry = contributions[role];
    if (entry?.role !== role || entry.agent !== roleIdentity[role] || entry.status !== 'contributed') return null;
  }
  if (contributions.verify.verdict !== 'pass') return null;
  return Object.fromEntries(['repair', 'check', 'produce'].map(role => [role, contributions[role].output]));
}
