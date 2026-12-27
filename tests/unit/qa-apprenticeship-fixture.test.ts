import { verifyRetiredAuth } from '../../scripts/qa/verify-retired-auth.mjs';
// @vitest-environment node
import { readFileSync } from 'node:fs';
import { randomBytes, randomUUID } from 'node:crypto';
import { runInNewContext } from 'node:vm';
import { load } from 'js-yaml';
import { describe, expect, it, vi } from 'vitest';
import { assertQaApprenticeshipEnrollment, scopeQaHolderAssignmentAlert } from '../../scripts/qa/qa-host-shop-alert-cleanup.mjs';
import { attestApprenticeshipCleanupOwner, requireApprenticeshipQaRunId } from '../../scripts/qa/exact-apprenticeship-cleanup-owner.mjs';
import { createQaAuthUser } from '../../scripts/qa/supabase-auth-fixtures.mjs';
import { hasApprovedPaidLearnerEnrollment, isApprovedPaidEnrollment } from '../../lib/learner/approved-paid-admission.mjs';
import { getRegisteredProgramStandard } from '@/lib/apprenticeship/registered-program-contract';
import { assertOperationalPlacement, resolveApprenticeshipRuntimeContext } from '@/lib/apprenticeship/runtime-context';
import { buildHostStudentCertificates } from '@/lib/certificates/host-shop-student-records';
import { hostStudentCertificatePdf } from '@/lib/certificates/host-shop-student-pdf';

const fixtureSource = readFileSync('scripts/qa/provision-apprenticeship-e2e.mjs', 'utf8');
// Execute the actual provision/cleanup functions. Only external I/O is replaced;
// admission, registered-standard resolution and certificate generation stay real.
const fixtureBody = fixtureSource.slice(fixtureSource.indexOf('const action ='));
const standard = getRegisteredProgramStandard('barber-apprenticeship')!;
const programId = '11111111-1111-4111-8111-111111111111';
type Row = Record<string, any>;

function fixtureHarness(runId = '12345-2-4') {
  const tables: Record<string, Row[]> = {
    programs: [{ id: programId, slug: 'barber-apprenticeship', organization_id: 'qa-org', tenant_id: 'qa-tenant' }],
    apprenticeship_standard_versions: [{
      standard_key: 'qa-barber-standard-version', program_slug: 'barber-apprenticeship',
      rapids_code: standard.standard.rapidsCode, registration_number: standard.sponsor.registrationNumber,
      revision_date: '2026-01-01', is_active: true,
    }],
    program_courses: [{ program_id: programId, course_id: 'qa-barber-course', is_required: true, order_index: 1 }],
    courses: [{ id: 'qa-barber-course', program_id: programId, is_active: true, status: 'published', course_lessons: [{ id: 'qa-barber-lesson', is_published: true }] }],
  };
  const users: Row[] = [];
  const files = new Map<string, string>();
  const writes: string[] = [];
  const db: any = {
    storage: { from: () => ({ list: async () => ({ data: [], error: null }) }) },
    from(table: string) {
      tables[table] ??= [];
      const predicates: ((row: Row) => boolean)[] = [];
      let mode = 'select', payload: Row | undefined, maximum = Infinity, offset = 0, single = false;
      const query: any = {
        select: () => query,
        eq: (key: string, value: unknown) => {
          const [relation, field] = key.split('.');
          predicates.push(row => field ? (row[relation] ?? []).some((child: Row) => child[field] === value) : row[key] === value);
          return query;
        },
        like: (key: string, pattern: string) => {
          const escaped = pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/%/g, '.*').replace(/_/g, '.');
          predicates.push(row => new RegExp(`^${escaped}$`).test(String(row[key] || ''))); return query;
        },
        in: (key: string, values: unknown[]) => { predicates.push(row => values.includes(row[key])); return query; },
        is: (key: string, value: unknown) => { predicates.push(row => value === null ? row[key] == null : row[key] === value); return query; },
        or: (expression: string) => {
          const alternatives = expression.split(',').map(clause => {
            const [key, operator, ...parts] = clause.split('.');
            const value = parts.join('.');
            return (row: Row) => operator === 'is' && value === 'null' ? row[key] == null : String(row[key]) === value;
          });
          predicates.push(row => alternatives.some(matches => matches(row)));
          return query;
        },
        order: () => query,
        limit: (value: number, options?: { referencedTable?: string }) => {
          if (!options?.referencedTable) maximum = value;
          return query;
        },
        range: (start: number, end: number) => { offset = start; maximum = end - start + 1; return query; },
        insert: (row: Row) => { mode = 'insert'; payload = row; return query; },
        upsert: (row: Row) => { mode = 'upsert'; payload = row; return query; },
        delete: () => { mode = 'delete'; return query; },
        single: () => { single = true; return query; },
        maybeSingle: () => { single = true; return query; },
        then(resolve: (value: unknown) => unknown, reject: (error: unknown) => unknown) {
          try {
            let rows = tables[table].filter(row => predicates.every(matches => matches(row)));
            if (mode === 'insert' || mode === 'upsert') {
              const row = JSON.parse(JSON.stringify({ id: randomUUID(), ...payload }));
              if (mode === 'upsert') tables[table] = tables[table].filter(existing => existing.id !== row.id);
              tables[table].push(row);
              rows = [row];
              writes.push(`${mode}:${table}`);
            } else if (mode === 'delete') {
              tables[table] = tables[table].filter(row => !rows.includes(row));
              writes.push(`delete:${table}`);
            }
            rows = rows.slice(offset, offset + maximum);
            return Promise.resolve({ data: single ? rows[0] ?? null : rows, error: null }).then(resolve, reject);
          } catch (error) { return Promise.reject(error).then(resolve, reject); }
        },
      };
      return query;
    },
    auth: { admin: {
      createUser: vi.fn(async (input: Row) => {
        const user = { id: randomUUID(), ...input };
        users.push(user);
        writes.push('auth:create');
        return { data: { user }, error: null };
      }),
      deleteUser: vi.fn(async (id: string, softDelete: boolean) => {
        expect(softDelete).toBe(true);
        users.find(user => user.id === id)!.deleted_at = new Date().toISOString();
        writes.push('auth:delete');
        return { error: null };
      }),
      getUserById: vi.fn(async (id: string) => ({ data: { user: users.find(user => user.id === id) }, error: null })),
    } },
  };
  const run = (action = 'provision', overrides: Record<string, string> = {}) => runInNewContext(
    `(async () => { ${fixtureBody}\n })()`, {
      verifyRetiredAuth, createClient: () => db, createQaAuthUser, attestApprenticeshipCleanupOwner, requireApprenticeshipQaRunId, assertQaApprenticeshipEnrollment, scopeQaHolderAssignmentAlert, randomBytes, URL, setTimeout,
      process: { argv: ['node', 'provision-apprenticeship-e2e.mjs', action], env: {
        NEXT_PUBLIC_SUPABASE_URL: 'https://isdgjcdabhxxozarmxta.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'offline-test-key',
        GITHUB_RUN_ID: '12345', QA_PORTAL_E2E_RUN_ID: runId, GITHUB_ENV: 'github-env', ...overrides,
      } },
      console: { log: vi.fn(), warn: vi.fn(), error: vi.fn() },
      writePrivateQaState: async (path: string, state: unknown) => { files.set(path, JSON.stringify(state)); },
      writeFile: async (path: string, content: string) => { files.set(path, (files.get(path) || '') + content); },
      readFile: async (path: string) => {
        if (!files.has(path)) throw new Error('ENOENT');
        return files.get(path);
      },
    },
  ) as Promise<void>;
  const state = () => JSON.parse(files.get('.qa-apprenticeship-e2e-state.json')!);
  const exportedEnv = () => Object.fromEntries((files.get('github-env') || '').trim().split('\n').map(line => line.split('=')));
  return { run, tables, users, files, writes, db, state, exportedEnv };
}

describe('isolated apprentice and Host Shop fixtures used by desktop shards', () => {
  it('recovers a synthetic shift after an interrupted clock-in without touching another site', async () => {
    const fixture = fixtureHarness('12345-1-snags');
    await fixture.run();
    const { placementId, apprentice, enrollmentId, shopId, partnerId } = fixture.state();
    expect(fixture.tables.shops[0]).toMatchObject({
      id: shopId, latitude: expect.any(Number), longitude: expect.any(Number),
    });
    expect(fixture.tables.apprentices[0]).toMatchObject({
      id: placementId, user_id: apprentice.id, enrollment_id: enrollmentId,
      shop_id: shopId, program_id: programId, status: 'active',
    });
    fixture.tables.apprentice_sites = [
      { id: shopId, shop_id: shopId, partner_id: partnerId }, { id: 'other-site' },
    ];
    fixture.tables.progress_entries = [
      { apprentice_id: placementId, submitted_by: apprentice.id, site_id: shopId,
        partner_id: partnerId, status: 'submitted' },
      { id: 'other-shift', site_id: 'other-site' },
    ];
    await fixture.run('cleanup');
    expect(fixture.tables.progress_entries).toEqual([{ id: 'other-shift', site_id: 'other-site' }]);
    expect(fixture.tables.apprentices).toEqual([]);
    expect(fixture.tables.apprentice_sites).toEqual([{ id: 'other-site' }]);
  });

  it('retains the clock record and ownership chain when hours are already linked', async () => {
    const fixture = fixtureHarness('12345-2-snags');
    await fixture.run();
    const { placementId, apprentice, shopId, partnerId } = fixture.state();
    fixture.tables.progress_entries = [{ apprentice_id: placementId, submitted_by: apprentice.id,
      site_id: shopId, partner_id: partnerId, status: 'submitted', hour_entry_id: 'linked' }];
    await expect(fixture.run('cleanup')).rejects.toThrow('retention review required');
    expect(fixture.tables.progress_entries).toHaveLength(1);
    expect(fixture.tables.apprentices).toHaveLength(1);
    expect(fixture.tables.shops).toHaveLength(1);
  });

  it('provisions both dedicated roles before every affected browser suite and retains independent cleanup', () => {
    const workflow: any = load(readFileSync('.github/workflows/e2e-desktop-chrome.yml', 'utf8'));
    const job = workflow.jobs['desktop-chrome-shard'];
    expect(job.strategy.matrix.shard).toEqual([1, 2, 3, 4]);
    expect(job.env.QA_PORTAL_E2E_RUN_ID).toBe('${{ github.run_id }}-${{ github.run_attempt }}-${{ matrix.shard }}');
    const steps: any[] = job.steps;
    const provision = steps.findIndex(step => step.run === 'node scripts/qa/provision-apprenticeship-e2e.mjs provision');
    const learner = steps.findIndex(step => step.run === 'node scripts/qa/provision-learner-program-holder-e2e.mjs provision');
    expect(provision).toBeGreaterThan(learner);
    expect(steps[provision].if).toBeUndefined();
    for (const index of steps.flatMap((step, index) => /playwright test|pnpm test:e2e/.test(step.run || '') ? [index] : [])) {
      expect(provision).toBeLessThan(index);
    }
    const cleanup = ['apprenticeship', 'learner-program-holder', 'remaining-portal'].map(name =>
      steps.findIndex(step => step.run === `node scripts/qa/provision-${name}-e2e.mjs cleanup`));
    expect(cleanup[0]).toBeGreaterThan(steps.findIndex(step => step.name === 'Run all cases in this desktop-chrome shard'));
    expect(cleanup[1]).toBeGreaterThan(cleanup[0]);
    expect(cleanup[2]).toBeGreaterThan(cleanup[1]);
    for (const index of cleanup) {
      const script = steps[index].run.replace(' cleanup', ' provision');
      const provisionStep = steps.find(step => step.run === script);
      expect(provisionStep.id).toBeTruthy();
      expect(steps[index].if).toContain('always()');
      const expression = steps[index].if.replace(/^\$\{\{\s*/, '').replace(/\s*\}\}$/, '');
      for (const outcome of ['success', 'failure', 'cancelled', 'skipped', undefined]) {
        const admitted = Function('steps', 'always', `return (${expression});`)(
          { [provisionStep.id]: { outcome } }, () => true,
        );
        expect(admitted).toBe(['success', 'failure', 'cancelled'].includes(outcome as string));
      }
    }
  });

  it('exports run-scoped dedicated credentials to both specs without borrowing another portal role', async () => {
    const first = fixtureHarness('12345-2-1'), fourth = fixtureHarness('12345-2-4');
    await first.run(); await fourth.run();
    for (const fixture of [first, fourth]) {
      const env = fixture.exportedEnv();
      const state = fixture.state();
      expect(Object.keys(env).sort()).toEqual(['E2E_APPRENTICE_EMAIL', 'E2E_APPRENTICE_PASSWORD', 'E2E_HOST_SHOP_EMAIL', 'E2E_HOST_SHOP_PASSWORD']);
      for (const [kind, prefix, role] of [['host', 'HOST_SHOP', 'host_shop'], ['apprentice', 'APPRENTICE', 'apprentice']]) {
        expect(env[`E2E_${prefix}_EMAIL`]).toBe(state[kind].email);
        expect(env[`E2E_${prefix}_PASSWORD`]).toBe(state[kind].password);
        expect(state[kind].email).toBe(`qa-e2e-${state.runId}-${kind}@qa.invalid`);
        const user = fixture.users.find(user => user.id === state[kind].id)!;
        expect(user.app_metadata).toMatchObject({ role, qa_e2e: true, qa_run_id: state.runId });
      }
    }
    expect(first.exportedEnv().E2E_HOST_SHOP_EMAIL).not.toBe(fourth.exportedEnv().E2E_HOST_SHOP_EMAIL);
    expect(first.exportedEnv().E2E_APPRENTICE_EMAIL).not.toBe(fourth.exportedEnv().E2E_APPRENTICE_EMAIL);
    for (const path of ['portal-responsive-design.spec.ts', 'registered-apprenticeship-authenticated.spec.ts']) {
      const source = readFileSync(`tests/e2e/${path}`, 'utf8');
      for (const variable of Object.keys(first.exportedEnv())) expect(source).toContain(`process.env.${variable}`);
    }
  });

  it('admits the generated apprentice through the real paid-admission gate while preserving denial rules', async () => {
    const fixture = fixtureHarness(); await fixture.run();
    const enrollment = fixture.tables.program_enrollments[0];
    expect(isApprovedPaidEnrollment(enrollment)).toBe(true);
    expect(await hasApprovedPaidLearnerEnrollment(fixture.db, fixture.state().apprentice.id)).toBe(true);
    expect(enrollment.draft_data).toMatchObject({ qa_e2e: true, qa_run_id: fixture.state().runId, disposable: true });
    for (const invalid of [
      { access_status: null }, { payment_status: 'qa_test' }, { self_pay_application_verified_at: null },
      { payment_reference: null }, { revoked_at: new Date().toISOString() },
    ]) expect(isApprovedPaidEnrollment({ ...enrollment, ...invalid })).toBe(false);
  });

  it('models learner course pagination and published lesson joins without limiting parent rows', async () => {
    const { db, tables } = fixtureHarness();
    tables.program_courses.push({ program_id: programId, course_id: 'another-course' });
    tables.courses.push(
      { id: 'another-course', is_active: true, status: 'published', course_lessons: [{ id: 'another-lesson', is_published: true }] },
      { id: 'draft-only-course', is_active: true, status: 'published', course_lessons: [{ id: 'draft-lesson', is_published: false }] },
    );
    const page = await db.from('program_courses').select('course_id').range(1, 1);
    expect(page.data.map((row: Row) => row.course_id)).toEqual(['another-course']);
    const available = await db.from('courses').select('id,course_lessons!inner(id)')
      .eq('is_active', true).eq('status', 'published').eq('course_lessons.is_published', true)
      .limit(1, { referencedTable: 'course_lessons' });
    expect(available.data.map((row: Row) => row.id)).toEqual(['qa-barber-course', 'another-course']);
  });

  it('resolves its actual placement, supervisor and active registered competencies through the runtime contract', async () => {
    const fixture = fixtureHarness(); await fixture.run();
    const state = fixture.state();
    const runtime = await resolveApprenticeshipRuntimeContext(fixture.db, { enrollmentId: state.enrollmentId });
    expect(runtime).not.toBeNull();
    expect(assertOperationalPlacement(runtime!)).toBe(runtime);
    expect(runtime!.placement?.id).toBe(state.placementId);
    expect(runtime!.shop?.id).toBe(state.hostShopId);
    expect(runtime!.partner?.id).toBe(state.partnerId);
    expect(runtime!.supervisor?.id).toBe(state.host.id);
    expect(runtime!.contract?.standard.competencies.length).toBeGreaterThan(0);
    expect(runtime!.enrollment.course_id).toBe('qa-barber-course');
    expect(fixture.tables.partner_users[0]).toMatchObject({ user_id: state.host.id, partner_id: state.partnerId, role: 'supervisor', status: 'active' });
    expect(fixture.tables.shop_staff[0]).toMatchObject({ user_id: state.host.id, shop_id: state.shopId, active: true });
  });

  it('derives a real downloadable enrollment certificate from its assigned apprentice without awarding completion', async () => {
    const fixture = fixtureHarness(); await fixture.run();
    const placements = fixture.tables.apprentice_placements.map(row => ({
      ...row, name: fixture.tables.profiles.find(profile => profile.id === row.student_id)!.full_name,
    }));
    const records = buildHostStudentCertificates(fixture.tables.shops as any, placements as any, [], fixture.tables.program_enrollments as any);
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({
      id: `placement-${fixture.state().placementId}`, status: 'enrolled', title: 'Certificate of Enrollment',
      studentId: fixture.state().apprentice.id, shopId: fixture.state().shopId,
    });
    expect(records[0].completion).toBeUndefined();
    const pdf = await hostStudentCertificatePdf(records[0]);
    expect(Buffer.from(pdf).subarray(0, 5).toString()).toBe('%PDF-');
  });

  it('recovers the original sealed receipt after losing the runner checkpoint without further writes', async () => {
    const fixture = fixtureHarness();
    await fixture.run();
    const original = fixture.state();
    const env = { QA_SEALED_RECOVERY_OWNER: original.runId };
    await fixture.run('cleanup');
    fixture.files.set('.qa-apprenticeship-e2e-state.json', JSON.stringify(original));
    const writes = fixture.writes.length;
    await expect(fixture.run('cleanup')).rejects.toThrow('could not attest');
    await fixture.run('cleanup', env);
    const list = vi.fn(async () => ({ data: [{ name: 'government_id' }], error: null }));
    fixture.db.storage.from = () => ({ list });
    await expect(fixture.run('cleanup', env)).rejects.toThrow('cleanup incomplete: apprentice documents');
    expect(list).toHaveBeenCalledWith(
      `${original.apprentice.id}/apprentice-documents/barber-apprenticeship/${original.enrollmentId}`,
      { limit: 1 },
    );
    fixture.tables.program_enrollments.push({ id: original.enrollmentId });
    await expect(fixture.run('cleanup', env)).rejects.toThrow('cleanup incomplete: program_enrollments');
    expect(fixture.writes).toHaveLength(writes);
  });

  it('can re-verify an exact cleanup without deleting anything twice', async () => {
    const fixture = fixtureHarness(); await fixture.run();
    await fixture.run('cleanup');
    const writes = fixture.writes.length;
    await fixture.run('cleanup');
    expect(fixture.writes).toHaveLength(writes);
    expect(fixture.users.every(user => Boolean(user.deleted_at))).toBe(true);
  });

  it('preserves the profile on a false Auth success and refuses changed ownership on resume', async () => {
    const fixture = fixtureHarness(); await fixture.run();
    const owner = fixture.state().apprentice.id;
    fixture.db.auth.admin.deleteUser.mockResolvedValueOnce({error:null});
    await expect(fixture.run('cleanup')).rejects.toThrow('Auth retirement not verified');
    const retained=fixture.tables.profiles.find(row=>row.id===owner);
    expect(retained).toBeDefined();
    retained!.email='other-fixture@example.invalid';
    const writes=fixture.writes.length;
    await expect(fixture.run('cleanup')).rejects.toThrow('non-fixture profile');
    expect(fixture.writes).toHaveLength(writes);
  });

  it('resumes Auth cleanup after an interrupted delete without repeating dependency deletes', async () => {
    const fixture = fixtureHarness(); await fixture.run();
    fixture.db.auth.admin.deleteUser.mockImplementationOnce(async (id: string) => {
      fixture.users.find(user => user.id === id)!.deleted_at = new Date().toISOString();
      throw new Error('connection lost after commit');
    });
    await expect(fixture.run('cleanup')).rejects.toThrow('connection lost');
    const dependencyDeletes = fixture.writes.filter(value => value.startsWith('delete:') && value !== 'delete:profiles').length;
    await fixture.run('cleanup');
    expect(fixture.writes.filter(value => value.startsWith('delete:') && value !== 'delete:profiles')).toHaveLength(dependencyDeletes);
    expect(fixture.users.every(user => Boolean(user.deleted_at))).toBe(true);
  });

  it('refuses to resume if a previously removed dependency is present', async () => {
    const fixture = fixtureHarness(); await fixture.run();
    const { enrollmentId } = fixture.state();
    await fixture.run('cleanup');
    fixture.tables.program_enrollments.push({ id: enrollmentId });
    const writes = fixture.writes.length;
    await expect(fixture.run('cleanup')).rejects.toThrow('cleanup incomplete: program_enrollments');
    expect(fixture.writes).toHaveLength(writes);
  });

  it('cleans only its checkpointed fixture and leaves canonical and unrelated records intact', async () => {
    const fixture = fixtureHarness(); await fixture.run();
    fixture.tables.profiles.push({ id: 'other-user', email: 'another-run@qa.invalid' });
    await fixture.run('cleanup');
    for (const table of ['partners', 'partner_users', 'shops', 'host_shops', 'shop_staff', 'program_enrollments', 'apprentice_placements']) {
      expect(fixture.tables[table]).toEqual([]);
    }
    expect(fixture.tables.profiles).toEqual([{ id: 'other-user', email: 'another-run@qa.invalid' }]);
    expect(fixture.tables.programs[0].id).toBe(programId);
    expect(fixture.tables.apprenticeship_standard_versions).toHaveLength(1);
    expect(fixture.users.every(user => Boolean(user.deleted_at))).toBe(true);
  });

  it('refuses cleanup before deleting anything when the placement gained regulated wage records', async () => {
    const fixture = fixtureHarness(); await fixture.run();
    fixture.tables.apprenticeship_wage_obligations = [{ id: 'retained-obligation', placement_id: fixture.state().placementId }];
    const before = fixture.writes.length;
    await expect(fixture.run('cleanup')).rejects.toThrow('retention review required');
    expect(fixture.writes).toHaveLength(before);
  });

  it('rejects the production database before any Auth or table mutation', async () => {
    const fixture = fixtureHarness();
    await expect(fixture.run('provision', { NEXT_PUBLIC_SUPABASE_URL: 'https://cuxzzpsyufcewtmicszk.supabase.co' }))
      .rejects.toThrow('only against the isolated QA project');
    expect(fixture.writes).toEqual([]);
    expect(fixture.files.size).toBe(0);
  });

  it('rejects the production database even with the retired opt-in flag set', async () => {
    // Owner order 2026-12-27: the apprenticeship fixture is bound to the
    // isolated QA project; QA_E2E_ALLOW_PRODUCTION_DISPOSABLES no longer
    // reopens production for this provisioner.
    const fixture = fixtureHarness();
    await expect(fixture.run('provision', {
      NEXT_PUBLIC_SUPABASE_URL: 'https://cuxzzpsyufcewtmicszk.supabase.co',
      QA_E2E_ALLOW_PRODUCTION_DISPOSABLES: '1',
    })).rejects.toThrow('only against the isolated QA project');
    expect(fixture.writes).toEqual([]);
    expect(fixture.files.size).toBe(0);
  });
});
