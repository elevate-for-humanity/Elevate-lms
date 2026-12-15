import {describe,expect,it} from 'vitest';
import {blockedPathReason} from '@/lib/devstudio/paris-blocked-path';
import {blockedPathReason as engineBlockedPathReason} from '@/lib/devstudio/paris-code-engineer';

describe('single-repair authorization cannot rewrite its own controls',()=>{
 it.each([
  'apps/admin/app/api/admin/dev-studio/repairs/11111111-1111-4111-8111-111111111111/admission/route.ts',
  'apps/admin/app/api/admin/dev-studio/own-engine/route.ts',
  'apps/admin/app/api/cron/paris-code-repair/route.ts',
  'lib/ai/runtime/single-repair-admission.mjs',
  'lib/paris-workflow-identity.ts',
  'supabase/migrations/20261215190000_paris_single_repair_admission.sql',
  'scripts/supabase/reviewed-stabilization-migrations.mjs',
  'scripts/supabase/paris-admission-schema.mjs',
  '.github/workflows/paris-code-repair.yml',
  'tests/unit/paris-single-repair-admission.test.ts',
  'tests/unit/paris-single-repair-fixture.ts',
  'tests/unit/paris-single-repair-guards.test.ts',
  'tests/unit/paris-single-repair-route.test.ts',
  'tests/unit/paris-own-engine-admission-isolation.test.ts',
  'tests/database/paris-single-repair-admission.node.test.mjs',
  'tests/database/fixtures/paris-single-repair-admission.sql',
  'tests/worker/paris-single-repair-workflow.test.mjs',
  'tests/helpers/paris-monitor-harness.mjs',
 ])('both planner guards deny %s',path=>{
  expect(blockedPathReason(path)).toBe('DENIED_PROTECTED');
  expect(engineBlockedPathReason(path)).toBe('DENIED_PROTECTED');
 });
 it.each(['lib/phone/extension-recipient.ts','apps/admin/app/api/admin/courses/route.ts',
  'components/StudentOverview.tsx','tests/unit/ordinary-app-regression.test.ts'])('retains ordinary repair access to %s',path=>{
  expect(blockedPathReason(path)).toBe('ALLOWED');
  expect(engineBlockedPathReason(path)).toBe('ALLOWED');
 });
});
