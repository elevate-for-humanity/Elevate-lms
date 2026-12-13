// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { readFileSync } from 'node:fs';

const mocks = vi.hoisted(() => ({ db: null as unknown, info: vi.fn(), error: vi.fn() }));
vi.mock('@/lib/logger', () => ({ logger: { info: mocks.info, error: mocks.error, warn: vi.fn() } }));
vi.mock('@/lib/supabase/admin', () => ({ requireAdminClient: async () => mocks.db }));
vi.mock('@/lib/audit-context', () => ({ setAuditContext: async () => {} }));
import { recordPaidCrmFollowUp } from '@/lib/enrollment/paid-crm-follow-up';
import { processApplicationSubmitted, type ApplicationSubmittedPayload } from '@/lib/admissions/process-application-submitted';
import { enqueueApplicationSubmission } from '@/lib/admissions/queue-application-submission';
import { GET } from '@/apps/admin/app/api/cron/process-application-submissions/route';
import { NextRequest } from 'next/server';

type Row = Record<string, any>;
class FixtureDatabase {
  rows: Record<string, Row[]> = {
    applications: [{ id: 'application-1', email: 'fixture_test@example.invalid', first_name: 'Safe', last_name: 'Fixture', program_slug: 'barber-apprenticeship', advisor_assigned: 'assigned-staff' }],
    programs: [{ id: 'program-barber', slug: 'barber-apprenticeship' }],
    crm_leads: [], leads: [], tasks: [], timeline_events: [], job_queue: [],
    program_enrollments: [], profiles: [],
    apprentice_document_types: [{ program_slug: 'barber-apprenticeship', document_type: 'existing-approved-key', is_required: true }],
  };
  writes: { table: string; operation: string; payload: any }[] = [];
  failures: { table: string; operation: string; skip?: number; code?: string; message?: string }[] = [];
  leadEmailKeys: string[] = [];
  beforeExecute?: (table: string, operation: string, payload: any) => void;
  asClient() { return this as unknown as SupabaseClient; }
  from(table: string) {
    if (!(table in this.rows)) throw new Error(`Unexpected table ${table}`);
    let operation = 'select'; let payload: any; let conflict: string | undefined; let single = false; let maximum = Infinity;
    const filters: ((row: Row) => boolean)[] = [];
    const query: any = {
      select: () => query,
      eq: (key: string, value: any) => {
        if (table === 'crm_leads' && key === 'email') this.leadEmailKeys.push(value);
        filters.push(row => row[key] === value);
        return query;
      },
      is: (key: string, value: null) => { filters.push(row => (row[key] ?? null) === value); return query; },
      in: (key: string, value: any[]) => { filters.push(row => value.includes(row[key])); return query; },
      lte: (key: string, value: any) => { filters.push(row => row[key] <= value); return query; },
      contains: (key: string, value: Row) => { filters.push(row => Object.entries(value).every(([k, v]) => row[key]?.[k] === v)); return query; },
      order: () => query,
      limit: (value: number) => { maximum = value; return query; },
      maybeSingle: () => { single = true; return query; },
      insert: (value: any) => { operation = 'insert'; payload = value; return query; },
      update: (value: any) => { operation = 'update'; payload = value; return query; },
      upsert: (value: any, options: any) => { operation = 'upsert'; payload = value; conflict = options?.onConflict; return query; },
      then: (resolve: (value: any) => void, reject: (error: any) => void) => Promise.resolve().then(() => {
        const failure = this.failures.find(item => item.table === table && item.operation === operation);
        if (failure && !failure.skip) {
          this.failures.splice(this.failures.indexOf(failure), 1);
          return { data: null, error: { code: failure.code || '42501', message: failure.message || 'fixture write denied' } };
        }
        if (failure?.skip) failure.skip--;
        this.beforeExecute?.(table, operation, payload);
        let result = this.rows[table].filter(row => filters.every(filter => filter(row))).slice(0, maximum);
        if (operation !== 'select') {
          this.writes.push({ table, operation, payload: structuredClone(payload) });
          if (operation === 'update') result.forEach(row => Object.assign(row, payload));
          else {
            result = [];
            for (const value of Array.isArray(payload) ? payload : [payload]) {
              if (operation === 'upsert' && this.rows[table].some(row => conflict === 'id' ? row.id === value.id : row.program_slug === value.program_slug && row.document_type === value.document_type)) continue;
              if (table === 'tasks' && ['id', 'program_id', 'instructions', 'title', 'due_days'].some(key => value[key] == null)) return { data: null, error: { code: '23502', message: 'fixture live task NOT NULL contract' } };
              if (table === 'crm_leads' && this.rows[table].some(row => row.email === value.email)) return { data: null, error: { code: '23505', message: 'fixture unique email' } };
              const inserted = { id: `fixture-${this.writes.length}-${result.length}`, ...structuredClone(value) };
              if (table === 'job_queue') Object.assign(inserted, { status: 'pending', attempts: 0, max_attempts: 3, ...value });
              this.rows[table].push(inserted); result.push(inserted);
            }
          }
        }
        return { data: single ? result[0] ?? null : result, error: null };
      }).then(resolve, reject),
    };
    return query;
  }
}

const payload: ApplicationSubmittedPayload = { applicationId: 'application-1', email: 'fixture_test@example.invalid', firstName: 'Safe', lastName: 'Fixture', programSlug: 'barber-apprenticeship', fundingType: 'self_pay' };
let db: FixtureDatabase;

it('blocks legacy fixture jobs before any downstream writes using the saved identity', async () => {
  db.rows.applications[0].email = ' portal@QA.INVALID ';
  const result = await processApplicationSubmitted(db.asClient(), { ...payload, email: 'portal@qa.invalid' });
  expect(result).toEqual({ success: true, skippedFixture: true });
  expect(db.writes).toHaveLength(0);
});

beforeEach(() => { db = new FixtureDatabase(); mocks.db = db.asClient(); vi.clearAllMocks(); vi.stubEnv('PARIS_APPLICATION_ANALYSIS_ENABLED', 'false'); vi.stubEnv('CRON_SECRET', 'fixture-cron-secret'); });

function addConfirmedEnrollment() {
  Object.assign(db.rows.applications[0], { status: 'enrolled', user_id: 'learner', enrollment_id: 'enrollment' });
  db.rows.profiles.push({ id: 'learner', email: ` ${payload.email.toUpperCase()} ` });
  db.rows.program_enrollments.push({
    id: 'enrollment', user_id: 'learner', student_id: 'learner', program_id: 'program-barber',
    program_slug: 'barber-apprenticeship', status: 'active', enrollment_state: 'active',
  });
}

describe('canonical admissions recovery', () => {
  it('distinguishes internal fixture skips from ordinary addresses and duplicates', async () => {
    const fixture = { ...payload, email: ' test@QA.INVALID ' };
    expect(await enqueueApplicationSubmission(db.asClient(), fixture)).toBe('skipped_fixture');
    expect(db.writes).toHaveLength(0);
    const ordinary = { ...payload, email: 'test@qa.invalid.example' };
    expect(await enqueueApplicationSubmission(db.asClient(), ordinary)).toBe('queued');
    expect(await enqueueApplicationSubmission(db.asClient(), ordinary)).toBe('duplicate');
    expect(db.rows.job_queue).toHaveLength(1);
  });

  it('queues intake and processes/replays one canonical lead, review, checklist and timeline', async () => {
    await enqueueApplicationSubmission(db.asClient(), payload);
    expect(db.writes.map(write => write.table)).toEqual(['job_queue']);
    expect(await processApplicationSubmitted(db.asClient(), payload)).toEqual({ success: true });
    expect(await processApplicationSubmitted(db.asClient(), payload)).toEqual({ success: true });
    expect(db.rows.leads).toHaveLength(0);
    expect(db.rows.crm_leads).toHaveLength(1);
    expect(db.rows.tasks).toHaveLength(5);
    expect(db.rows.tasks.filter(row => row.title === 'Review application')).toHaveLength(1);
    expect(db.rows.timeline_events).toHaveLength(1);
    expect(db.rows.apprentice_document_types).toEqual([{ program_slug: 'barber-apprenticeship', document_type: 'existing-approved-key', is_required: true }]);
    expect(db.leadEmailKeys).toContain(payload.email);
    const intake = readFileSync('apps/marketing/app/api/applications/route.ts', 'utf8');
    expect(intake).not.toContain('onApplicationSubmitted');
    expect(intake).toContain('await enqueueApplicationSubmission(adminDb,');
  });

  it('initializes an unconfigured binder durably and preserves it on replay', async () => {
    db.rows.apprentice_document_types = [];
    await processApplicationSubmitted(db.asClient(), payload);
    await processApplicationSubmitted(db.asClient(), payload);
    expect(db.rows.apprentice_document_types.map((row) => row.document_type)).toEqual([
      'government_id', 'ssn_card', 'hs_diploma_or_ged',
      'income_verification', 'proof_of_residency',
    ]);
    expect(db.writes.filter(write => write.table === 'apprentice_document_types')).toHaveLength(1);
  });

  it('preserves progressed CRM stage and its existing owner for new staff tasks', async () => {
    db.rows.crm_leads.push({ id: 'retained-lead', email: payload.email, stage: 'converted', status: 'won', owner_user_id: 'existing-staff' });
    await processApplicationSubmitted(db.asClient(), payload);
    expect(db.rows.crm_leads[0]).toMatchObject({ stage: 'converted', status: 'won', owner_user_id: 'existing-staff' });
    expect(db.rows.tasks.every(row => row.assigned_to === 'existing-staff')).toBe(true);
  });

  it('retains a verified late conversion without creating fresh admissions checklist tasks', async () => {
    addConfirmedEnrollment();
    db.rows.crm_leads.push({ id: 'lead', application_id: payload.applicationId, email: payload.email,
      stage: 'converted', status: 'won', profile_id: 'learner', enrollment_id: 'enrollment' });
    expect(await processApplicationSubmitted(db.asClient(), payload)).toEqual({ success: true });
    expect(db.rows.tasks).toEqual([]);
    expect(db.rows.timeline_events).toHaveLength(1);
  });

  it.each(['active', 'paused'])('preserves a different lead and skips intake tasks for a verified %s enrollment', async status => {
    addConfirmedEnrollment();
    db.rows.program_enrollments[0].status = status;
    const otherLead = { id: 'lead', email: payload.email, application_id: 'other-application',
      profile_id: 'learner', enrollment_id: 'other-enrollment', stage: 'converted', status: 'won', owner_user_id: 'other-advisor' };
    db.rows.crm_leads.push({ ...otherLead });
    expect(await processApplicationSubmitted(db.asClient(), payload)).toEqual({ success: true });
    expect(db.rows.crm_leads).toEqual([otherLead]);
    expect(db.rows.tasks).toEqual([]);
    expect(db.rows.timeline_events).toHaveLength(1);
  });

  it.each(['learner', 'student', 'program', 'slug', 'withdrawn', 'revoked', 'profile', 'profile-email'])(
    'retains the application advisor for checklist tasks when the enrollment fails %s verification', async mismatch => {
      addConfirmedEnrollment();
      const enrollment = db.rows.program_enrollments[0];
      if (mismatch === 'learner') enrollment.user_id = 'different-learner';
      if (mismatch === 'student') enrollment.student_id = 'different-student';
      if (mismatch === 'program') enrollment.program_id = 'different-program';
      if (mismatch === 'slug') enrollment.program_slug = 'different-slug';
      if (mismatch === 'withdrawn') enrollment.enrollment_state = 'withdrawn';
      if (mismatch === 'revoked') enrollment.revoked_at = new Date().toISOString();
      if (mismatch === 'profile-email') db.rows.profiles[0].email = 'unrelated@example.invalid';
      if (mismatch === 'profile') db.rows.profiles = [];
      db.rows.crm_leads.push({ id: 'other-lead', email: payload.email, application_id: 'other-application',
        stage: 'converted', status: 'won', owner_user_id: 'other-advisor' });
      expect(await processApplicationSubmitted(db.asClient(), payload)).toEqual({ success: true });
      expect(db.rows.tasks).toHaveLength(5);
      expect(db.rows.tasks.every(task => task.assigned_to === 'assigned-staff')).toBe(true);
    },
  );

  it.each([
    { duplicate_of_application_id: 'canonical' }, { revoked_at: '2026-01-01T00:00:00Z' },
    { status: 'duplicate' }, { status: 'revoked' },
  ])('finishes an obsolete application job without intake side effects (%j)', async marker => {
    Object.assign(db.rows.applications[0], marker);
    vi.stubEnv('PARIS_APPLICATION_ANALYSIS_ENABLED', 'true');
    expect(await processApplicationSubmitted(db.asClient(), payload)).toEqual({ success: true });
    const canonicalLead = { id: 'open', email: payload.email, stage: 'new', status: 'new' };
    db.rows.crm_leads.push({ ...canonicalLead });
    expect(await processApplicationSubmitted(db.asClient(), payload)).toEqual({ success: true });
    expect(db.rows.crm_leads).toEqual([canonicalLead]);
    expect(db.writes).toEqual([]);
  });

  it.each([false, true])('matches a normalized email with literal wildcard characters, including on an insert race (%s)', async race => {
    const targetEmail = 'jo*_%+x@example.invalid';
    const rawEmail = ` ${targetEmail.toUpperCase()} `;
    db.rows.applications[0].email = rawEmail;
    const unrelated = { id: 'unrelated', email: 'joanna_%+x@example.invalid', stage: 'new', status: 'new' };
    const exact = { id: 'exact', email: targetEmail, stage: 'new', status: 'new' };
    db.rows.crm_leads.push({ ...unrelated });
    if (race) {
      db.beforeExecute = (table, operation) => {
        if (table === 'crm_leads' && operation === 'insert') {
          db.beforeExecute = undefined;
          db.rows.crm_leads.push({ ...exact });
        }
      };
    } else {
      db.rows.crm_leads.push({ ...exact });
    }
    expect(await processApplicationSubmitted(db.asClient(), { ...payload, email: rawEmail })).toEqual({ success: true });
    expect(db.rows.crm_leads[0]).toEqual(unrelated);
    expect(db.rows.crm_leads[1]).toMatchObject({ id: 'exact', application_id: payload.applicationId });
    expect(db.leadEmailKeys).toEqual(race ? [targetEmail, targetEmail] : [targetEmail]);
  });

  it('does not inherit the owner of a foreign lead inserted during an email conflict', async () => {
    db.beforeExecute = (table, operation) => {
      if (table === 'crm_leads' && operation === 'insert') {
        db.rows.crm_leads.push({ id: 'winner', email: payload.email, application_id: 'other-application',
          stage: 'converted', status: 'won', owner_user_id: 'other-advisor' });
        db.beforeExecute = undefined;
      }
    };
    expect(await processApplicationSubmitted(db.asClient(), payload)).toEqual({ success: true });
    expect(db.rows.crm_leads).toHaveLength(1);
    expect(db.rows.tasks).toHaveLength(5);
    expect(db.rows.tasks.every(task => task.assigned_to === 'assigned-staff')).toBe(true);
  });

  it('preserves another enrollment and its reminder when an old submission and payment arrive', async () => {
    const original = { id: 'lead', email: payload.email, application_id: 'other-application',
      profile_id: 'learner', enrollment_id: 'other-enrollment', stage: 'converted', status: 'won' };
    db.rows.crm_leads.push({ ...original });
    const reminder = {id: 'other-reminder', application_id: 'other-application', type: 'enrollment-followup', status: 'completed'};
    db.rows.follow_up_reminders = [reminder];
    expect(await processApplicationSubmitted(db.asClient(), payload)).toEqual({success: true});
    await recordPaidCrmFollowUp(db.asClient(), payload.applicationId, 'Confirm start date');
    await recordPaidCrmFollowUp(db.asClient(), payload.applicationId, 'Confirm start date');
    expect(db.rows.crm_leads).toEqual([original]);
    expect(db.rows.follow_up_reminders).toHaveLength(2);
    expect(db.rows.follow_up_reminders[0]).toEqual(reminder);
    expect(db.rows.follow_up_reminders[1]).toMatchObject({application_id:payload.applicationId,lead_id:null});
  });

  it.each(['active', 'paused'])('retains a prior %s enrollment whose CRM conversion is delayed', async status => {
    Object.assign(db.rows.applications[0], { created_at: '2026-10-02T00:00:00Z', user_id: 'learner' });
    db.rows.applications.push({ id: 'prior', created_at: '2026-10-01T00:00:00Z', user_id: 'learner',
      enrollment_id: 'prior-enrollment', status: 'enrolled' });
    db.rows.program_enrollments.push({ id: 'prior-enrollment', user_id: 'learner', status });
    const lead = { id: 'lead', email: payload.email, application_id: 'prior', profile_id: 'learner', enrollment_id: null,
      stage: 'application_received', status: 'in_progress', owner_user_id: 'prior-owner' };
    db.rows.crm_leads.push({ ...lead });
    expect(await processApplicationSubmitted(db.asClient(), payload)).toEqual({ success: true });
    expect(db.rows.crm_leads).toEqual([lead]);
    expect(db.rows.tasks).toHaveLength(5);
    expect(db.rows.tasks.every(task => task.assigned_to === 'assigned-staff')).toBe(true);
  });

  it('retries a concurrent prior conversion without transferring its lead or owner', async () => {
    db.rows.applications[0].created_at = '2026-10-02T00:00:00Z';
    const prior = { id: 'prior', created_at: '2026-10-01T00:00:00Z', enrollment_id: null as string | null };
    const lead = { id: 'lead', email: payload.email, application_id: 'prior', enrollment_id: null as string | null,
      stage: 'application_received', status: 'in_progress', owner_user_id: 'prior-owner' };
    db.rows.applications.push(prior);
    db.rows.crm_leads.push(lead);
    db.beforeExecute = (table, operation) => {
      if (table === 'crm_leads' && operation === 'update') {
        db.beforeExecute = undefined;
        prior.enrollment_id = 'prior-enrollment';
        Object.assign(lead, { stage: 'converted', status: 'won', enrollment_id: 'prior-enrollment' });
      }
    };
    expect(await processApplicationSubmitted(db.asClient(), payload)).toMatchObject({ success: false, retryable: true });
    expect(db.rows.tasks).toHaveLength(0);
    expect(await processApplicationSubmitted(db.asClient(), payload)).toEqual({ success: true });
    expect(lead).toMatchObject({ application_id: 'prior', stage: 'converted', enrollment_id: 'prior-enrollment' });
    expect(db.rows.tasks).toHaveLength(5);
    expect(db.rows.tasks.every(task => task.assigned_to === 'assigned-staff')).toBe(true);
  });

  it('leaves a prior duplicate attached to the lead when it belongs to a different canonical application', async () => {
    db.rows.applications[0].created_at = '2026-10-02T00:00:00Z';
    db.rows.applications.push({ id: 'child', created_at: '2026-10-01T00:00:00Z', duplicate_of_application_id: 'different-canonical' });
    db.rows.crm_leads.push({ id: 'lead', email: payload.email, application_id: 'child', stage: 'new', status: 'new' });
    expect(await processApplicationSubmitted(db.asClient(), payload)).toEqual({ success: true });
    expect(db.rows.crm_leads[0].application_id).toBe('child');
  });

  it('moves an open lead to a newer application and its canonical program, but rejects a stale replay', async () => {
    Object.assign(db.rows.applications[0],{ created_at:'2026-10-02T00:00:00Z' });
    db.rows.applications.push({id:'prior',created_at:'2026-10-01T00:00:00Z'});
    db.rows.crm_leads.push({id:'lead',email:payload.email,application_id:'prior',program_slug:'old-program',stage:'applied',status:'open'});
    expect(await processApplicationSubmitted(db.asClient(),payload)).toEqual({success:true});
    expect(db.rows.crm_leads[0]).toMatchObject({application_id:payload.applicationId,program_slug:'barber-apprenticeship'});
    db.rows.applications.push({id:'newer',created_at:'2026-10-03T00:00:00Z'});
    Object.assign(db.rows.crm_leads[0],{application_id:'newer',program_slug:'newer-program'});
    expect(await processApplicationSubmitted(db.asClient(),payload)).toEqual({success:true});
    expect(db.rows.crm_leads[0]).toMatchObject({application_id:'newer',program_slug:'newer-program'});
  });

  it('reuses a completed legacy review task without reopening or duplicating it', async () => {
    const prior = { id: 'legacy-review', related_type: 'application', related_id: payload.applicationId, title: 'Review application from Safe Fixture', status: 'completed', assigned_to: 'legacy-owner' };
    db.rows.tasks.push({ ...prior });
    await processApplicationSubmitted(db.asClient(), payload);
    expect(db.rows.tasks.filter(row => row.title.startsWith('Review application'))).toEqual([prior]);
    expect(db.rows.tasks).toHaveLength(5);
  });

  it('retries a real returned binder error through the cron lease and completes without duplicates', async () => {
    await enqueueApplicationSubmission(db.asClient(), payload);
    db.failures.push({ table: 'apprentice_document_types', operation: 'select', code: '08006' });
    const request = () => new NextRequest('https://admin.example.invalid/api/cron/process-application-submissions', { headers: { authorization: 'Bearer fixture-cron-secret' } });
    const first = await GET(request());
    expect(first.status).toBe(503);
    expect(db.rows.job_queue[0]).toMatchObject({ status: 'pending', attempts: 1, last_error: 'ADMISSIONS_BINDER_08006' });
    expect(db.rows.tasks).toHaveLength(0);
    db.rows.job_queue[0].run_after = new Date(Date.now() - 1000).toISOString();
    const second = await GET(request());
    expect(second.status).toBe(200);
    expect(db.rows.job_queue[0]).toMatchObject({ status: 'completed', attempts: 2 });
    expect(db.rows.crm_leads).toHaveLength(1);
    expect(db.rows.tasks).toHaveLength(5);
  });

  it('resumes a partial task failure without repeating successful writes', async () => {
    db.failures.push({ table: 'tasks', operation: 'upsert', skip: 2 });
    expect(await processApplicationSubmitted(db.asClient(), payload)).toMatchObject({ success: false });
    expect(db.rows.tasks).toHaveLength(2);
    expect(await processApplicationSubmitted(db.asClient(), payload)).toEqual({ success: true });
    expect(db.rows.tasks).toHaveLength(5);
    expect(db.rows.crm_leads).toHaveLength(1);
  });

  it('rejects queue identity mismatches before any admissions write', async () => {
    expect(await processApplicationSubmitted(db.asClient(), { ...payload, email: 'other@example.invalid' })).toMatchObject({ success: false });
    expect(db.writes).toHaveLength(0);
  });

  it('propagates a returned queue error rather than reporting a queued success', async () => {
    db.failures.push({ table: 'job_queue', operation: 'upsert' });
    await expect(enqueueApplicationSubmission(db.asClient(), payload)).rejects.toThrow('APPLICATION_AUTOMATION_QUEUE_WRITE_FAILED:42501');
    expect(db.rows.job_queue).toHaveLength(0);
  });

  it('satisfies live required task fields and safely coalesces concurrent writers', async () => {
    const outcomes = await Promise.all([enqueueApplicationSubmission(db.asClient(), payload), enqueueApplicationSubmission(db.asClient(), payload)]);
    expect(outcomes.sort()).toEqual(['duplicate', 'queued']);
    expect(db.rows.job_queue).toHaveLength(1);
    const results = await Promise.all([processApplicationSubmitted(db.asClient(), payload), processApplicationSubmitted(db.asClient(), payload)]);
    expect(results.every(result => result.success)).toBe(true);
    expect(db.rows.crm_leads).toHaveLength(1);
    expect(db.rows.tasks).toHaveLength(5);
    expect(db.rows.timeline_events).toHaveLength(1);
    expect(db.rows.tasks.every(row => row.id && row.program_id === 'program-barber' && row.instructions)).toBe(true);
  });

  it('never replaces or resets an existing exhausted submission job', async () => {
    db.rows.job_queue.push({ id: 'original-job', type: 'application_submitted', payload, status: 'failed', attempts: 3, max_attempts: 3 });
    await enqueueApplicationSubmission(db.asClient(), payload);
    expect(db.rows.job_queue).toEqual([{ id: 'original-job', type: 'application_submitted', payload, status: 'failed', attempts: 3, max_attempts: 3 }]);
    expect(db.writes).toHaveLength(0);
  });

  it('stops an unknown-program job for review without consuming its remaining retries', async () => {
    db.rows.applications[0].program_slug = 'other';
    await enqueueApplicationSubmission(db.asClient(), payload);
    const response = await GET(new NextRequest('https://admin.example.invalid/api/cron/process-application-submissions', { headers: { authorization: 'Bearer fixture-cron-secret' } }));
    expect(response.status).toBe(503);
    expect(db.rows.job_queue[0]).toMatchObject({ status: 'failed', attempts: 1, last_error: 'ADMISSIONS_PROGRAM_REVIEW_REQUIRED' });
    expect(db.rows.tasks).toHaveLength(0);
    expect(db.rows.crm_leads).toHaveLength(0);
  });

  it('stores only allowlisted stage/code and never a database message containing private data', async () => {
    await enqueueApplicationSubmission(db.asClient(), payload);
    db.failures.push({ table: 'tasks', operation: 'upsert', code: '23502', message: 'private person@example.invalid values' });
    const response = await GET(new NextRequest('https://admin.example.invalid/api/cron/process-application-submissions', { headers: { authorization: 'Bearer fixture-cron-secret' } }));
    expect(response.status).toBe(503);
    expect(db.rows.job_queue[0]).toMatchObject({ status: 'failed', attempts: 1, last_error: 'ADMISSIONS_TASKS_23502' });
    expect(JSON.stringify(mocks.error.mock.calls)).not.toContain('private person');
    expect(db.rows.job_queue[0].last_error).not.toContain('@');
  });

  it('uses a verified saved program ID and never substitutes the queue program', async () => {
    db.rows.applications[0].program_id = 'program-barber';
    db.rows.applications[0].program_slug = 'other';
    expect(await processApplicationSubmitted(db.asClient(), { ...payload, programSlug: 'untrusted-queue-program' })).toEqual({ success: true });
    expect(db.rows.tasks.every(row => row.program_id === 'program-barber')).toBe(true);
  });

  it('rejects unauthenticated cron callers before opening the queue', async () => {
    const response = await GET(new NextRequest('https://admin.example.invalid/api/cron/process-application-submissions'));
    expect(response.status).toBe(401);
    expect(db.writes).toHaveLength(0);
  });

  const dueJob = (id: string, extra: Row = {}) => ({
    id, type: 'application_submitted', payload, status: 'pending', attempts: 0, max_attempts: 3,
    run_after: new Date(Date.now() - 1000).toISOString(), ...extra,
  });
  const cronRequest = () => new NextRequest('https://admin.example.invalid/api/cron/process-application-submissions', {
    headers: { authorization: 'Bearer fixture-cron-secret' },
  });

  it('skips both retained and cleaned-up fixtures without failing a mixed batch or replaying tasks', async () => {
    const email = 'learner@qa.invalid';
    db.rows.applications.push({ id: 'qa', email });
    const fixtures = ['qa', 'removed'].map(applicationId =>
      dueJob(applicationId, { payload: { ...payload, applicationId, email } }));
    db.rows.job_queue.push(...fixtures, dueJob('eligible'));
    const response = await GET(cronRequest());
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ processed: 1, skipped: 2, failed: 0 });
    for (const row of fixtures) expect(row).toMatchObject({
      status: 'completed', processed_at: null, payload: { email, processingOutcome: 'skipped_fixture' },
    });
    expect((await GET(cronRequest())).status).toBe(200);
    expect(db.rows.tasks).toHaveLength(5);
    expect(db.rows.crm_leads).toHaveLength(1);
  });

  it('keeps a mismatched fixture payload against a real application visible as a failure', async () => {
    db.rows.job_queue.push(dueJob('wrong', { payload: { ...payload, email: 'wrong@qa.invalid' } }));
    const response = await GET(cronRequest());
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ processed: 0, failed: 1 });
    expect(db.rows.tasks).toHaveLength(0);
  });

  it('terminalizes an exhausted prefix without replaying it and processes the later eligible submission', async () => {
    const old = Array.from({ length: 10 }, (_, i) => dueJob(`exhausted-${i}`, {
      attempts: 3, last_error: 'retained-original-evidence', error: 'retained-original-error',
    }));
    const failed = dueJob('already-failed', { status: 'failed', attempts: 3, last_error: 'do-not-change' });
    db.rows.job_queue.push(...old, failed, dueJob('eligible'));
    const response = await GET(cronRequest());
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ processed: 1, failed: 10, terminalized: 10, claims: 1 });
    for (const row of old) expect(row).toMatchObject({ status: 'failed', attempts: 3, max_attempts: 3,
      last_error: 'retained-original-evidence', error: 'retained-original-error' });
    expect(failed).toMatchObject({ status: 'failed', attempts: 3, last_error: 'do-not-change' });
    expect(db.rows.job_queue.find(row => row.id === 'eligible')).toMatchObject({ status: 'completed', attempts: 1 });
    expect(db.rows.crm_leads).toHaveLength(1);
    expect(db.rows.tasks).toHaveLength(5);
    expect((await GET(cronRequest())).status).toBe(200);
    expect(old.every(row => row.attempts === 3)).toBe(true);
  });

  it.each(['attempts', 'max_attempts', 'run_after', 'status'])('retains an owner update to %s instead of terminalizing a stale snapshot', async key => {
    const row = dueJob('changed-owner', { attempts: 3 });
    db.rows.job_queue.push(row);
    db.beforeExecute = (table, operation, change) => {
      if (table === 'job_queue' && operation === 'update' && change?.status === 'failed') {
        db.beforeExecute = undefined;
        Object.assign(row, { [key]: key === 'status' ? 'completed' : key === 'run_after'
          ? new Date(Date.now() + 60000).toISOString() : 4 });
      }
    };
    const response = await GET(cronRequest());
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ processed: 0, failed: 0, skipped: 1, terminalized: 0, claims: 0 });
    expect(row.status).not.toBe('failed');
    expect(db.rows.tasks).toHaveLength(0);
  });

  it('keeps live exhausted leases untouched and bounds a scan to 50 rows and 10 successful claims', async () => {
    const live = dueJob('live', { status: 'processing', attempts: 3, run_after: new Date(Date.now() + 60000).toISOString() });
    db.rows.job_queue.push(live, ...Array.from({ length: 61 }, (_, i) => dueJob(`queued-${i}`)));
    const response = await GET(cronRequest());
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ processed: 10, claims: 10, total: 50 });
    expect(db.rows.job_queue.filter(row => row.status === 'completed')).toHaveLength(10);
    expect(live).toMatchObject({ status: 'processing', attempts: 3 });
    expect(db.rows.job_queue.filter(row => row.id.startsWith('queued-') && row.attempts === 0)).toHaveLength(51);
  });

  it('retains a completion-stage SQLSTATE without persisting its private error message', async () => {
    db.rows.job_queue.push(dueJob('completion-error'));
    db.failures.push({ table: 'job_queue', operation: 'update', skip: 1, code: '23502', message: 'private-completion@example.invalid details' });
    const response = await GET(cronRequest());
    expect(response.status).toBe(503);
    expect(db.rows.job_queue[0]).toMatchObject({ status: 'failed', attempts: 1,
      last_error: 'ADMISSIONS_QUEUE_COMPLETE_23502', error: 'ADMISSIONS_QUEUE_COMPLETE_23502' });
    expect(JSON.stringify(mocks.error.mock.calls)).not.toContain('private-completion');
  });

  it('does not overwrite an extended lease when completion and failure receipts lose ownership', async () => {
    const row = dueJob('renewed-lease');
    db.rows.job_queue.push(row);
    const renewed = new Date(Date.now() + 10 * 60000).toISOString();
    db.beforeExecute = (table, operation, change) => {
      if (table === 'job_queue' && operation === 'update' && change?.status === 'completed') {
        db.beforeExecute = undefined;
        row.run_after = renewed;
      }
    };
    const response = await GET(cronRequest());
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ processed: 0, failed: 1, skipped: 1 });
    expect(row).toMatchObject({ status: 'processing', attempts: 1, run_after: renewed });
    expect(row).not.toHaveProperty('last_error');
  });

  it.each(['select', 'update'])('sanitizes %s failures at the batch boundary while returning failure status', async operation => {
    db.rows.job_queue.push(dueJob('batch-error'));
    db.failures.push({ table: 'job_queue', operation, code: '42501', message: 'private-batch@example.invalid details' });
    const response = await GET(cronRequest());
    expect(response.status).toBe(500);
    expect(JSON.stringify(mocks.error.mock.calls)).not.toContain('private-batch');
    expect(JSON.stringify(mocks.error.mock.calls)).toContain(`ADMISSIONS_QUEUE_${operation === 'select' ? 'FETCH' : 'CLAIM'}_42501`);
  });
});
