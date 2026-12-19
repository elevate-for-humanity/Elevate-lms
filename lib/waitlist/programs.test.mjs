import test from 'node:test';
import assert from 'node:assert/strict';
import { WAITLIST_PROGRAMS, isWaitlistProgram, waitlistProgramName } from './programs.mjs';

test('every API-accepted waitlist program has page copy (no Program Not Found dead ends)', () => {
  for (const slug of ['fssa', 'cna', 'hvac-technician', 'medical-assistant', 'phlebotomy', 'barber-apprenticeship', 'cosmetology-apprenticeship', 'welding', 'electrical', 'plumbing', 'forklift']) {
    assert.equal(isWaitlistProgram(slug), true, slug);
    assert.ok(WAITLIST_PROGRAMS[slug].name.length > 0, slug);
    assert.ok(WAITLIST_PROGRAMS[slug].description.length > 0, slug);
  }
});

test('non-waitlist programs are rejected', () => {
  assert.equal(isWaitlistProgram('cdl-training'), false);
  assert.equal(isWaitlistProgram(''), false);
  assert.equal(waitlistProgramName('nope'), null);
  assert.equal(waitlistProgramName('cna'), 'Certified Nursing Assistant (CNA)');
});
