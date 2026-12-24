/**
 * ZORA verify-kit contract (Dec 23, 2026): ZORA_VERIFICATION_SECRET
 * has existed in platform_secrets since Dec 13, 2026. This contract
 * pins every consumer to actually reading it — and to failing closed
 * or alarming when it is absent, never silently skipping her step.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(path, 'utf8');

describe('ZORA_VERIFICATION_SECRET consumers', () => {
  it.each([
    ['lib/ai/runtime/code-repair.ts', 'certifyVerifiedRepair signing'],
    ['lib/ai/unified/executors.ts', 'unified ZORA verify executor'],
    ['lib/devstudio/os/task-runner.ts', 'Dev Studio task runner verification'],
    ['lib/ai/zora-alarm.ts', 'secret alarm'],
  ])('%s reads the platform secret', (path) => {
    expect(read(path)).toContain("getSecret('ZORA_VERIFICATION_SECRET')");
  });

  it('the task runner alarms instead of silently skipping when the secret is absent', () => {
    const runner = read('lib/devstudio/os/task-runner.ts');
    expect(runner).toContain('checkZoraSecret');
    expect(runner).toContain('ZORA_VERIFICATION_SECRET_MISSING');
  });

  it('the unified executor fails closed without the secret', () => {
    expect(read('lib/ai/unified/executors.ts')).toContain("throw new Error('ZORA_SIGNING_SECRET_REQUIRED')");
  });

  it('the unified executor records signed verdicts in the compliance ledger', () => {
    const executors = read('lib/ai/unified/executors.ts');
    expect(executors).toContain('recordComplianceEvent');
    expect(executors).toContain("action: 'zora.verdict_signed'");
  });

  it('the compliance items route records ZORA actions in the ledger', () => {
    const route = read('apps/admin/app/api/compliance/items/route.ts');
    expect(route).toContain('recordComplianceEvent');
    expect(route).toContain("'zora.finding_created'");
    expect(route).toContain("'zora.correction_applied'");
  });
});
