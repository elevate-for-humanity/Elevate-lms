import { describe, expect, it } from 'vitest';
import {
  AGENT_WRITE_CAPABILITIES,
  HARD_DENIED_WRITE_SCOPES,
  UNSCOPED_STUDENT_READ_TOOLS,
  authorizeAgentWrite,
  authorizeAgentWriteScope,
  canResolveZoraCorrection,
} from '@/lib/ai/write-capabilities';

describe('AI write capability matrix', () => {
  it.each([
    ['PARIS', 'applications.approve'],
    ['PARIS', 'communications.bulkEmail'],
    ['PARIS', 'studio.engineering.execute'],
    ['PARIS', 'devstudio.gitPush'],
    ['PARIS', 'workflows.runTests'],
    ['PARIS', 'deployments.autopilot'],
    ['PARIS', 'enrollments.create'],
    ['PARIS', 'communications.remind'],
    ['ELLIE', 'risk.assignCounselor'],
    ['ELLIE', 'courses.edit'],
    ['ELLIE', 'enrollments.create'],
    ['ELLIE', 'communications.remind'],
    ['LIZZY', 'documents.sendForSignature'],
    ['LIZZY', 'email.sendTest'],
    ['LIZZY', 'communications.remind'],
    ['LIZZY', 'trials.manage'],
    ['ZORA', 'compliance.findings.create'],
    ['ZORA', 'compliance.remediation.create'],
    ['ZORA', 'compliance.release-hold.create'],
    ['ZORA', 'compliance.items.correct'],
  ] as const)('%s can perform its permitted write %s', (agent, tool) => {
    expect(authorizeAgentWrite(agent, tool).allowed).toBe(true);
  });

  it.each([
    ['PARIS', 'courses.edit', 'AGENT_WRITE_SCOPE_DENIED'],
    ['ELLIE', 'devstudio.gitPush', 'AGENT_WRITE_SCOPE_DENIED'],
    ['LIZZY', 'applications.approve', 'AGENT_WRITE_SCOPE_DENIED'],
    ['PARIS', 'quickbooks.syncPayroll', 'AGENT_HARD_DENIED'],
    ['ELLIE', 'quickbooks.syncExpenses', 'AGENT_HARD_DENIED'],
    ['LIZZY', 'payouts.markPaid', 'AGENT_HARD_DENIED'],
    ['ZORA', 'certificates.issue', 'AGENT_HARD_DENIED'],
    ['LIZZY', 'migrations.rollback', 'AGENT_HARD_DENIED'],
    ['PARIS', 'records.delete', 'AGENT_HARD_DENIED'],
    ['ELLIE', 'payments.change', 'AGENT_HARD_DENIED'],
    ['LIZZY', 'funding.approve', 'AGENT_HARD_DENIED'],
    ['ZORA', 'credentials.award', 'AGENT_HARD_DENIED'],
    ['PARIS', 'students.update.unrelated', 'AGENT_HARD_DENIED'],
  ] as const)('%s receives the expected denial for %s', (agent, tool, code) => {
    expect(authorizeAgentWrite(agent, tool)).toMatchObject({ allowed: false, code });
  });

  it.each(HARD_DENIED_WRITE_SCOPES)('hard-denies the %s scope for every agent', (scope) => {
    for (const agent of Object.keys(AGENT_WRITE_CAPABILITIES)) {
      expect(authorizeAgentWriteScope(agent, scope)).toMatchObject({ allowed: false, code: 'AGENT_HARD_DENIED' });
    }
  });

  it('denies unregistered writes by default', () => {
    expect(authorizeAgentWrite('PARIS', 'future.unreviewed.write')).toMatchObject({
      allowed: false,
      code: 'AGENT_WRITE_SCOPE_UNKNOWN',
    });
  });

  it('does not expose tenant-wide student lists to AI agents', () => {
    expect(UNSCOPED_STUDENT_READ_TOOLS).toEqual(['students.search', 'enrollments.search']);
  });
});

describe('LIZZY capability audit (Dec 23, 2026)', () => {
  // Every write tool LIZZY's queue engine dispatches maps to HER OWN
  // task_queues scope — explicitly, per tool. Before this audit the
  // global scopes (repair_branches/testing/pull_requests, all PARIS
  // scopes) silently vetoed every one of these for LIZZY, including
  // studio.engineering.execute, whose owner-fenced dispatch path in
  // her engine was dead code behind the veto.
  it.each([
    'courses.generate',
    'studio.engineering.execute',
    'studio.runtime.exec',
    'workflows.runTests',
    'browser.launch',
    'browser.execute',
    'devstudio.gitPush',
  ])('LIZZY %s resolves to her own task_queues scope', (tool) => {
    expect(authorizeAgentWrite('LIZZY', tool)).toMatchObject({ allowed: true, scope: 'task_queues' });
  });

  it.each([
    ['documents.sendForSignature', 'documents'],
    ['email.sendTest', 'notifications'],
    ['communications.remind', 'notifications'],
    ['video.generate', 'operational_records'],
    ['trials.manage', 'operational_records'],
  ] as const)('LIZZY %s uses her %s scope', (tool, scope) => {
    expect(authorizeAgentWrite('LIZZY', tool)).toMatchObject({ allowed: true, scope });
  });

  // Other lanes' work stays other lanes': no LIZZY override reaches
  // into intake, curriculum, communications, protected deployments,
  // learner support, or database administration, and the hard-denied
  // scopes stay hard-denied even though the registry lists her.
  it.each([
    ['applications.approve', 'AGENT_WRITE_SCOPE_DENIED'],
    ['courses.edit', 'AGENT_WRITE_SCOPE_DENIED'],
    ['courses.publish', 'AGENT_WRITE_SCOPE_DENIED'],
    ['communications.bulkEmail', 'AGENT_WRITE_SCOPE_DENIED'],
    ['deployments.autopilot', 'AGENT_WRITE_SCOPE_DENIED'],
    ['risk.flagLearner', 'AGENT_WRITE_SCOPE_DENIED'],
    ['risk.assignCounselor', 'AGENT_WRITE_SCOPE_DENIED'],
    ['migrations.run', 'AGENT_WRITE_SCOPE_DENIED'],
    ['migrations.applyAll', 'AGENT_WRITE_SCOPE_DENIED'],
    ['quickbooks.syncPayroll', 'AGENT_HARD_DENIED'],
    ['quickbooks.syncExpenses', 'AGENT_HARD_DENIED'],
    ['payouts.markPaid', 'AGENT_HARD_DENIED'],
    ['certificates.issue', 'AGENT_HARD_DENIED'],
    ['migrations.rollback', 'AGENT_HARD_DENIED'],
  ] as const)('LIZZY %s is denied (%s)', (tool, code) => {
    expect(authorizeAgentWrite('LIZZY', tool)).toMatchObject({ allowed: false, code });
  });

  // The task_queues overrides are LIZZY-specific: the same tools keep
  // their own lanes' scopes for the agents that own the work.
  it('does not leak the LIZZY override to other agents', () => {
    expect(authorizeAgentWrite('PARIS', 'studio.engineering.execute')).toMatchObject({ allowed: true, scope: 'repair_branches' });
    expect(authorizeAgentWrite('ELLIE', 'courses.generate')).toMatchObject({ allowed: true, scope: 'curriculum_corrections' });
    expect(authorizeAgentWrite('ZORA', 'browser.execute')).toMatchObject({ allowed: false, code: 'AGENT_WRITE_SCOPE_DENIED' });
  });
});

describe('ZORA capability audit (Dec 23, 2026)', () => {
  // The two risk tools are ZORA's (flagLearner is registered to her
  // alone) but their global scope was learner_support — ELLIE's lane —
  // so the scope map silently vetoed the compliance agent on her own
  // tools. Each now resolves to HER compliance scope for her act:
  // flagging records a risk finding; assigning a counselor creates
  // the remediation (intervention) task.
  it.each([
    ['risk.flagLearner', 'audit_findings'],
    ['risk.assignCounselor', 'remediation_tasks'],
  ] as const)('ZORA %s resolves to her own %s scope', (tool, scope) => {
    expect(authorizeAgentWrite('ZORA', tool)).toMatchObject({ allowed: true, scope });
  });

  // Her four compliance tools already resolved to her scopes; pin the
  // full set so the matrix cannot drift again.
  it.each([
    ['compliance.findings.create', 'audit_findings'],
    ['compliance.remediation.create', 'remediation_tasks'],
    ['compliance.release-hold.create', 'release_holds'],
    ['compliance.items.correct', 'compliance_corrections'],
  ] as const)('ZORA %s uses her %s scope', (tool, scope) => {
    expect(authorizeAgentWrite('ZORA', tool)).toMatchObject({ allowed: true, scope });
  });

  // The overrides are ZORA-specific and per-act: ELLIE keeps the
  // global learner_support scope for assignCounselor, and no other
  // agent gains either risk tool through ZORA's overrides.
  it('does not leak the ZORA overrides to other agents', () => {
    expect(authorizeAgentWrite('ELLIE', 'risk.assignCounselor')).toMatchObject({ allowed: true, scope: 'learner_support' });
    expect(authorizeAgentWrite('PARIS', 'risk.flagLearner')).toMatchObject({ allowed: false, code: 'AGENT_WRITE_SCOPE_DENIED' });
    expect(authorizeAgentWrite('PARIS', 'risk.assignCounselor')).toMatchObject({ allowed: false, code: 'AGENT_WRITE_SCOPE_DENIED' });
    expect(authorizeAgentWrite('LIZZY', 'risk.flagLearner')).toMatchObject({ allowed: false, code: 'AGENT_WRITE_SCOPE_DENIED' });
    expect(authorizeAgentWrite('LIZZY', 'risk.assignCounselor')).toMatchObject({ allowed: false, code: 'AGENT_WRITE_SCOPE_DENIED' });
  });

  // No override reaches into the Dev Studio execution scopes: ZORA
  // verifies, she does not execute — those stay PARIS scopes for her,
  // and the credential_awards hard denial stays hard-denied.
  it.each([
    'studio.runtime.exec',
    'studio.engineering.execute',
    'workflows.runTests',
    'browser.launch',
    'browser.execute',
  ])('ZORA %s is scope-denied (no execution override)', (tool) => {
    expect(authorizeAgentWrite('ZORA', tool)).toMatchObject({ allowed: false, code: 'AGENT_WRITE_SCOPE_DENIED' });
  });

  it('ZORA certificates.issue stays hard-denied', () => {
    expect(authorizeAgentWrite('ZORA', 'certificates.issue')).toMatchObject({ allowed: false, code: 'AGENT_HARD_DENIED' });
  });
});

describe('ELLIE capability audit (Dec 23, 2026 all-lane audit)', () => {
  // The scope side of the ELLIE engineering fix: repair_branches was
  // always PARIS's scope for ELLIE — the registry listing was the
  // dishonest half, and it is what changed (see the ELLIE registry
  // honesty describe in ai-lanes-shell.test.ts). Her authorization
  // position is unchanged.
  it('ELLIE studio.engineering.execute resolves to PARIS repair_branches scope and is denied', () => {
    expect(authorizeAgentWrite('ELLIE', 'studio.engineering.execute')).toMatchObject({
      allowed: false, scope: 'repair_branches', code: 'AGENT_WRITE_SCOPE_DENIED',
    });
  });

  // Her own tools resolve to her own scopes; pin the full set so the
  // matrix cannot drift again.
  it.each([
    ['courses.edit', 'curriculum_corrections'],
    ['courses.publish', 'curriculum_corrections'],
    ['courses.generate', 'curriculum_corrections'],
    ['enrollments.create', 'course_assignments'],
    ['communications.remind', 'learner_support'],
    ['risk.assignCounselor', 'learner_support'],
  ] as const)('ELLIE %s uses her %s scope', (tool, scope) => {
    expect(authorizeAgentWrite('ELLIE', tool)).toMatchObject({ allowed: true, scope });
  });

  // PARIS's de-listed tools keep their scope denials for him: the
  // registry changed, the authorization did not.
  it.each([
    ['courses.edit', 'curriculum_corrections'],
    ['courses.publish', 'curriculum_corrections'],
    ['courses.generate', 'curriculum_corrections'],
    ['video.generate', 'operational_records'],
    ['trials.manage', 'operational_records'],
  ] as const)('PARIS %s stays denied on the other lane scope %s', (tool, scope) => {
    expect(authorizeAgentWrite('PARIS', tool)).toMatchObject({
      allowed: false, scope, code: 'AGENT_WRITE_SCOPE_DENIED',
    });
  });
});

describe('ZORA correction separation of duties', () => {
  const correction = { id: 'compliance-42', createdBy: 'ZORA' };

  it('does not allow ZORA to verify its own correction', () => {
    expect(canResolveZoraCorrection({
      agent: 'ZORA',
      correction,
      verification: { correctionId: correction.id, verifiedBy: 'ZORA', status: 'verified' },
    })).toMatchObject({ allowed: false, code: 'ZORA_SELF_APPROVAL_DENIED' });
  });

  it('requires matching independent verification before closing a correction', () => {
    expect(canResolveZoraCorrection({ agent: 'PARIS', correction })).toMatchObject({
      allowed: false,
      code: 'ZORA_SEPARATE_VERIFICATION_REQUIRED',
    });
    expect(canResolveZoraCorrection({
      agent: 'PARIS',
      correction,
      verification: { correctionId: 'different-item', verifiedBy: 'LIZZY', status: 'verified' },
    })).toMatchObject({ allowed: false, code: 'ZORA_SEPARATE_VERIFICATION_REQUIRED' });
    expect(canResolveZoraCorrection({
      agent: 'PARIS',
      correction,
      verification: { correctionId: correction.id, verifiedBy: 'PARIS', status: 'verified' },
    })).toMatchObject({ allowed: true, code: 'ZORA_CORRECTION_VERIFIED' });
  });
});
