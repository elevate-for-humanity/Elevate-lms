import test from 'node:test';
import assert from 'node:assert/strict';
import { isLiveApplicationStatus, findPendingApplication } from './pending-application.mjs';
import { staffPositionLabel } from './staff-positions.mjs';

test('only pending and in_review applications are live', () => {
  assert.equal(isLiveApplicationStatus('pending'), true);
  assert.equal(isLiveApplicationStatus('in_review'), true);
  for (const status of ['approved', 'rejected', 'denied', 'withdrawn', 'submitted', '', null, undefined]) {
    assert.equal(isLiveApplicationStatus(status), false, String(status));
  }
});

test('findPendingApplication returns the intake reference for a live row', async () => {
  const db = {
    from(table) {
      const chain = {
        select() { return chain; },
        eq() { return chain; },
        in() { return chain; },
        order() { return chain; },
        limit() { return chain; },
        async maybeSingle() {
          if (table === 'employer_applications') return { data: { id: 'dest-1', status: 'pending' }, error: null };
          return { data: { id: 'intake-1' }, error: null };
        },
      };
      return chain;
    },
  };
  const found = await findPendingApplication(db, { applicationType: 'employer', destinationTable: 'employer_applications', email: 'a@b.co' });
  assert.deepEqual(found, { referenceNumber: 'intake-1', destinationId: 'dest-1' });
});

test('findPendingApplication returns null when nothing is live', async () => {
  const db = {
    from() {
      const chain = {
        select() { return chain; }, eq() { return chain; }, in() { return chain; },
        order() { return chain; }, limit() { return chain; },
        async maybeSingle() { return { data: null, error: null }; },
      };
      return chain;
    },
  };
  assert.equal(await findPendingApplication(db, { applicationType: 'staff', destinationTable: 'staff_applications', email: 'a@b.co' }), null);
});

test('staff position labels never expose raw values to applicants', () => {
  assert.equal(staffPositionLabel('career_services'), 'Career Services');
  assert.equal(staffPositionLabel('instructor'), 'Instructor');
  assert.equal(staffPositionLabel('general'), 'General Interest');
  assert.equal(staffPositionLabel(''), 'General Interest');
  assert.equal(staffPositionLabel('something_unlisted'), 'General Interest');
});
