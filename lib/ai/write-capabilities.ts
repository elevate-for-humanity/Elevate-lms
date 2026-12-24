export type WriteAgent = 'PARIS' | 'ELLIE' | 'LIZZY' | 'ZORA';

export const HARD_DENIED_WRITE_SCOPES = [
  'record_deletion',
  'payment_changes',
  'credential_awards',
  'funding_approval',
  'unrelated_student_records',
] as const;

// These existing list endpoints are not assignment-scoped; do not expose a
// tenant-wide student roster to any AI agent until a scoped read path exists.
export const UNSCOPED_STUDENT_READ_TOOLS = ['students.search', 'enrollments.search'] as const;

export type HardDeniedWriteScope = (typeof HARD_DENIED_WRITE_SCOPES)[number];
export type WriteScope =
  | HardDeniedWriteScope
  | 'intake'
  | 'communications'
  | 'repair_branches'
  | 'pull_requests'
  | 'testing'
  | 'protected_deployments'
  | 'learner_support'
  | 'course_assignments'
  | 'curriculum_corrections'
  | 'documents'
  | 'task_queues'
  | 'schedules'
  | 'notifications'
  | 'operational_records'
  | 'audit_findings'
  | 'remediation_tasks'
  | 'release_holds'
  | 'compliance_corrections'
  | 'database_administration';

export const AGENT_WRITE_CAPABILITIES: Readonly<Record<WriteAgent, {
  allowed: readonly WriteScope[];
  denied: readonly WriteScope[];
}>> = {
  PARIS: {
    allowed: ['intake', 'communications', 'repair_branches', 'pull_requests', 'testing', 'protected_deployments'],
    denied: ['learner_support', 'course_assignments', 'curriculum_corrections', 'documents', 'task_queues', 'schedules', 'notifications', 'operational_records', 'audit_findings', 'remediation_tasks', 'release_holds', 'compliance_corrections', 'database_administration', ...HARD_DENIED_WRITE_SCOPES],
  },
  ELLIE: {
    allowed: ['learner_support', 'course_assignments', 'curriculum_corrections'],
    denied: ['intake', 'communications', 'repair_branches', 'pull_requests', 'testing', 'protected_deployments', 'documents', 'task_queues', 'schedules', 'notifications', 'operational_records', 'audit_findings', 'remediation_tasks', 'release_holds', 'compliance_corrections', 'database_administration', ...HARD_DENIED_WRITE_SCOPES],
  },
  LIZZY: {
    allowed: ['documents', 'task_queues', 'schedules', 'notifications', 'operational_records', 'curriculum_corrections'],
    denied: ['intake', 'communications', 'repair_branches', 'pull_requests', 'testing', 'protected_deployments', 'learner_support', 'course_assignments', 'audit_findings', 'remediation_tasks', 'release_holds', 'compliance_corrections', 'database_administration', ...HARD_DENIED_WRITE_SCOPES],
  },
  ZORA: {
    allowed: ['audit_findings', 'remediation_tasks', 'release_holds', 'compliance_corrections'],
    denied: ['intake', 'communications', 'repair_branches', 'pull_requests', 'testing', 'protected_deployments', 'learner_support', 'course_assignments', 'curriculum_corrections', 'documents', 'task_queues', 'schedules', 'notifications', 'operational_records', 'database_administration', ...HARD_DENIED_WRITE_SCOPES],
  },
};

export const TOOL_WRITE_SCOPES: Readonly<Record<string, WriteScope>> = {
  'applications.approve': 'intake',
  'enrollments.create': 'course_assignments',
  'courses.edit': 'curriculum_corrections',
  'courses.publish': 'curriculum_corrections',
  'courses.generate': 'curriculum_corrections',
  'quickbooks.syncPayroll': 'payment_changes',
  'quickbooks.syncExpenses': 'payment_changes',
  'payouts.markPaid': 'payment_changes',
  'certificates.issue': 'credential_awards',
  'communications.remind': 'learner_support',
  'communications.bulkEmail': 'communications',
  'risk.flagLearner': 'learner_support',
  'risk.assignCounselor': 'learner_support',
  'documents.sendForSignature': 'documents',
  'email.sendTest': 'notifications',
  'video.generate': 'operational_records',
  'workflows.runTests': 'testing',
  'deployments.autopilot': 'protected_deployments',
  'migrations.run': 'database_administration',
  'migrations.applyAll': 'database_administration',
  'migrations.rollback': 'record_deletion',
  'devstudio.gitPush': 'pull_requests',
  'trials.manage': 'operational_records',
  'browser.launch': 'testing',
  'browser.execute': 'testing',
  'studio.runtime.exec': 'repair_branches',
  'studio.engineering.execute': 'repair_branches',
  'records.delete': 'record_deletion',
  'payments.change': 'payment_changes',
  'funding.approve': 'funding_approval',
  'credentials.award': 'credential_awards',
  'students.update.unrelated': 'unrelated_student_records',
  'compliance.findings.create': 'audit_findings',
  'compliance.remediation.create': 'remediation_tasks',
  'compliance.release-hold.create': 'release_holds',
  'compliance.items.correct': 'compliance_corrections',
};

const AGENT_SPECIFIC_TOOL_WRITE_SCOPES: Readonly<Record<string, Partial<Record<WriteAgent, WriteScope>>>> = {
  'enrollments.create': { PARIS: 'intake', ELLIE: 'course_assignments' },
  'communications.remind': { PARIS: 'communications', ELLIE: 'learner_support', LIZZY: 'notifications' },
  // LIZZY's engine drains the Dev Studio task queue; dispatching a governed
  // course build is a task-queue operation for her, not curriculum authorship
  // (ELLIE keeps the curriculum_corrections scope for the same tool).
  'courses.generate': { LIZZY: 'task_queues' },
  // LIZZY capability audit (Dec 23, 2026): every other tool LIZZY's queue
  // engine is registered to execute was silently vetoed by the GLOBAL
  // scope, which belongs to another lane (repair_branches/testing/
  // pull_requests are PARIS scopes). For LIZZY each of these is a
  // task-queue dispatch — she claims a queued row and dispatches it
  // under the row owner's identity and fences (the engineering owner
  // fence in lib/ai/lizzy/engine.ts, plus each tool's own approval and
  // role gates, which are unchanged). Her act is queue execution, so
  // her scope is task_queues — explicitly, per tool, never inherited.
  'studio.engineering.execute': { LIZZY: 'task_queues' },
  'studio.runtime.exec': { LIZZY: 'task_queues' },
  'workflows.runTests': { LIZZY: 'task_queues' },
  'browser.launch': { LIZZY: 'task_queues' },
  'browser.execute': { LIZZY: 'task_queues' },
  'devstudio.gitPush': { LIZZY: 'task_queues' },
  // ZORA capability audit (Dec 23, 2026): the two risk tools are
  // registered to ZORA (flagLearner to her alone) but their GLOBAL
  // scope is learner_support — ELLIE's lane — so the scope map
  // silently vetoed the compliance agent on her own tools. Per-agent
  // act, same tool (the communications.remind precedent): when ZORA
  // flags a learner, her act is recording a compliance risk finding
  // (audit_findings); when she assigns a counselor, her act is
  // creating a remediation task — the student_interventions record
  // (remediation_tasks). ELLIE keeps learner_support for
  // assignCounselor; no other agent gains either tool through these
  // overrides.
  'risk.flagLearner': { ZORA: 'audit_findings' },
  'risk.assignCounselor': { ZORA: 'remediation_tasks' },
};

export type WriteAuthorization = {
  allowed: boolean;
  scope: WriteScope | null;
  code: string;
  reason: string;
};

export function authorizeAgentWriteScope(agent: string, scope: WriteScope): WriteAuthorization {
  if (HARD_DENIED_WRITE_SCOPES.includes(scope as HardDeniedWriteScope)) {
    return { allowed: false, scope, code: 'AGENT_HARD_DENIED', reason: `The ${scope} scope is prohibited for AI agents.` };
  }
  if (!(agent in AGENT_WRITE_CAPABILITIES)) {
    return { allowed: false, scope, code: 'AGENT_UNKNOWN', reason: 'No write capabilities are defined for this agent.' };
  }
  const capability = AGENT_WRITE_CAPABILITIES[agent as WriteAgent];
  if (capability.allowed.includes(scope)) return { allowed: true, scope, code: 'AGENT_WRITE_ALLOWED', reason: '' };
  return { allowed: false, scope, code: 'AGENT_WRITE_SCOPE_DENIED', reason: `The ${agent} agent is not granted the ${scope} scope.` };
}

export function authorizeAgentWrite(agent: string, toolName: string): WriteAuthorization {
  const agentScope = AGENT_SPECIFIC_TOOL_WRITE_SCOPES[toolName]?.[agent as WriteAgent];
  const scope = agentScope ?? TOOL_WRITE_SCOPES[toolName] ?? null;
  if (!scope) return { allowed: false, scope: null, code: 'AGENT_WRITE_SCOPE_UNKNOWN', reason: 'This write tool has no explicitly approved scope.' };
  return authorizeAgentWriteScope(agent, scope);
}

export function canResolveZoraCorrection(input: {
  agent: string;
  correction: { id: string; createdBy: string };
  verification?: { correctionId?: string; verifiedBy?: string; status?: string };
}): WriteAuthorization {
  const { agent, correction, verification } = input;
  if (agent === correction.createdBy) {
    return { allowed: false, scope: 'compliance_corrections', code: 'ZORA_SELF_APPROVAL_DENIED', reason: 'An agent cannot verify or close its own compliance correction.' };
  }
  if (!verification || typeof verification.correctionId !== 'string' || verification.correctionId !== correction.id || verification.status !== 'verified' || typeof verification.verifiedBy !== 'string' || !verification.verifiedBy || verification.verifiedBy === correction.createdBy) {
    return { allowed: false, scope: 'compliance_corrections', code: 'ZORA_SEPARATE_VERIFICATION_REQUIRED', reason: 'A different verifier must record a verified result for this correction before it can be closed.' };
  }
  return { allowed: true, scope: 'compliance_corrections', code: 'ZORA_CORRECTION_VERIFIED', reason: '' };
}
