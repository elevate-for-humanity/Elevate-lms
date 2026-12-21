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
    ['ZORA', 'risk.assignCounselor', 'AGENT_WRITE_SCOPE_DENIED'],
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
