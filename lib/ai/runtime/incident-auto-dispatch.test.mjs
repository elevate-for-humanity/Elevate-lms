import test from 'node:test';
import assert from 'node:assert/strict';
import {
  planIncidentAutoDispatch,
  dispatchMonitoringIncidents,
} from './incident-auto-dispatch.mjs';

const SHA = 'a'.repeat(40);

function incident(overrides = {}) {
  return {
    id: 'inc-1', tenant_id: null, incident_type: 'workflow', status: 'investigating',
    affected_services: ['course_access'], description: 'Learner cannot open course.',
    created_by: 'user-1', remediation: null, ...overrides,
  };
}
function job(overrides = {}) {
  return {
    id: 'job-1', user_id: 'user-1', tool_name: 'workflow_diagnostic', status: 'completed',
    tool_args: { incident_id: 'inc-1', workflow: 'course_access' }, ...overrides,
  };
}

test('plan: only validated monitoring incidents with matching diagnostics dispatch', () => {
  assert.deepEqual(planIncidentAutoDispatch(incident(), job()),
    { workflow: 'course_access', fingerprint: 'portal-workflow:inc-1' });
  assert.equal(planIncidentAutoDispatch(incident({ status: 'monitoring' }), job()), null);
  assert.equal(planIncidentAutoDispatch(incident({ status: 'resolved' }), job()), null);
  assert.equal(planIncidentAutoDispatch(incident({ affected_services: ['billing_setup'] }), job()), null);
  assert.equal(planIncidentAutoDispatch(incident(), job({ user_id: 'someone-else' })), null);
  assert.equal(planIncidentAutoDispatch(incident(), job({ tool_args: { incident_id: 'inc-2', workflow: 'course_access' } })), null);
  assert.equal(planIncidentAutoDispatch(incident(), job({ status: 'failed' })), null);
  assert.equal(planIncidentAutoDispatch(incident(), null), null);
});

// Minimal supabase-js-shaped fake: filter chains, maybeSingle, and
// awaitable selects; updates mutate the in-memory rows.
function fakeDb(tables) {
  const makeBuilder = (table, mode, patch) => {
    const filters = [];
    const builder = {
      select() { return builder; },
      eq(column, value) { filters.push((row) => String(row[column]) === String(value) || (column.includes('->>') && matchText(row, column, value))); return builder; },
      in(column, values) { filters.push((row) => values.includes(row[column])); return builder; },
      order() { return builder; },
      limit() { return builder; },
      async maybeSingle() {
        const rows = tables[table].filter((row) => filters.every((f) => f(row)));
        if (mode === 'update') {
          if (!rows[0]) return { data: null, error: null };
          Object.assign(rows[0], patch);
          return { data: rows[0], error: null };
        }
        return { data: rows[0] ?? null, error: null };
      },
      then(resolve, reject) {
        try {
          const rows = tables[table].filter((row) => filters.every((f) => f(row)));
          resolve({ data: rows, error: null });
        } catch (error) { reject(error); }
      },
    };
    return builder;
  };
  function matchText(row, column, value) {
    const key = column.split('->>').pop();
    const source = column.startsWith('tool_args') ? row.tool_args : row;
    return String(source?.[key]) === String(value);
  }
  return {
    from(table) {
      return {
        select: () => makeBuilder(table, 'select'),
        update: (patch) => makeBuilder(table, 'update', patch),
      };
    },
  };
}

test('dispatch: a monitoring incident with no repair enqueues exactly one corrective repair', async () => {
  const tables = {
    platform_incidents: [incident()],
    devstudio_jobs: [job()],
    paris_code_repairs: [],
  };
  const enqueued = [];
  const outcomes = await dispatchMonitoringIncidents(fakeDb(tables), {
    enqueue: async (input) => { enqueued.push(input); tables.paris_code_repairs.push({ id: 'repair-1', status: 'queued', fingerprint: input.fingerprint }); return { id: 'repair-1' }; },
    certifiedSha: () => null,
    actorId: 'paris-actor',
  });
  assert.equal(enqueued.length, 1);
  assert.equal(enqueued[0].fingerprint, 'portal-workflow:inc-1');
  assert.match(enqueued[0].goal, /untrusted diagnostic data/);
  assert.deepEqual(outcomes, [{ incidentId: 'inc-1', outcome: 'dispatched', repairId: 'repair-1' }]);
  // Dispatch alone never closes or moves the incident.
  assert.equal(tables.platform_incidents[0].status, 'investigating');
});

test('dispatch: incident moves to monitoring only on certified production evidence', async () => {
  const tables = {
    platform_incidents: [incident({ status: 'identified' })],
    devstudio_jobs: [job()],
    paris_code_repairs: [{ id: 'repair-1', status: 'verified', fingerprint: 'portal-workflow:inc-1', verification: {}, release_sha: SHA, error_code: null }],
  };
  let enqueued = 0;
  const outcomes = await dispatchMonitoringIncidents(fakeDb(tables), {
    enqueue: async () => { enqueued++; },
    certifiedSha: (repair) => (repair.status === 'verified' ? SHA : null),
    actorId: 'paris-actor',
  });
  assert.equal(enqueued, 0);
  assert.equal(outcomes[0].outcome, 'certified-monitoring');
  assert.equal(tables.platform_incidents[0].status, 'monitoring');
  assert.match(tables.platform_incidents[0].remediation, new RegExp(SHA));
  // Never auto-resolved: a user retry is still required.
  assert.notEqual(tables.platform_incidents[0].status, 'resolved');
});

test('dispatch: an uncertified verified-status repair does not move the incident', async () => {
  const tables = {
    platform_incidents: [incident({ status: 'identified' })],
    devstudio_jobs: [job()],
    paris_code_repairs: [{ id: 'repair-1', status: 'verified', fingerprint: 'portal-workflow:inc-1', verification: {}, release_sha: SHA, error_code: null }],
  };
  const outcomes = await dispatchMonitoringIncidents(fakeDb(tables), {
    enqueue: async () => { throw new Error('must not enqueue'); },
    certifiedSha: () => null,
    actorId: 'paris-actor',
  });
  assert.equal(outcomes[0].outcome, 'repair-in-flight');
  assert.equal(tables.platform_incidents[0].status, 'identified');
});

test('dispatch: a blocked repair leaves the incident identified with the error recorded', async () => {
  const tables = {
    platform_incidents: [incident()],
    devstudio_jobs: [job()],
    paris_code_repairs: [{ id: 'repair-1', status: 'blocked', fingerprint: 'portal-workflow:inc-1', verification: {}, release_sha: null, error_code: 'SOURCE_EVIDENCE_MISSING' }],
  };
  const outcomes = await dispatchMonitoringIncidents(fakeDb(tables), {
    enqueue: async () => { throw new Error('must not enqueue'); },
    certifiedSha: () => null,
    actorId: 'paris-actor',
  });
  assert.equal(outcomes[0].outcome, 'repair-blocked');
  assert.equal(tables.platform_incidents[0].status, 'identified');
  assert.match(tables.platform_incidents[0].remediation, /SOURCE_EVIDENCE_MISSING/);
});
