import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applicationBlocksNewSubmission,
  isDeadApplicationStatus,
  missingDocumentsMessage,
  partnerBlocksNewSubmission,
  requiredDocumentLabel,
} from './host-shop-apply-rules.mjs';

test('rejected, denied, and withdrawn applications are dead and never block a fresh application', () => {
  for (const status of ['rejected', 'denied', 'withdrawn', ' Rejected ']) {
    assert.equal(isDeadApplicationStatus(status), true, status);
    assert.equal(applicationBlocksNewSubmission({ status }), false, status);
  }
});

test('live applications still block a duplicate submission', () => {
  for (const status of ['submitted', 'drafted', 'approved', 'under_review', 'pending']) {
    assert.equal(applicationBlocksNewSubmission({ status }), true, status);
  }
  assert.equal(applicationBlocksNewSubmission(null), false);
  assert.equal(applicationBlocksNewSubmission(undefined), false);
});

test('a partner blocks only when someone can sign in to it; unknown owner count fails closed', () => {
  assert.equal(partnerBlocksNewSubmission(null, null), false);
  assert.equal(partnerBlocksNewSubmission({ id: 'p1' }, 2), true);
  assert.equal(partnerBlocksNewSubmission({ id: 'p1' }, 0), false);
  assert.equal(partnerBlocksNewSubmission({ id: 'p1' }, null), true);
  assert.equal(partnerBlocksNewSubmission({ id: 'p1' }, undefined), true);
});

test('document errors name documents, never internal field identifiers', () => {
  const message = missingDocumentsMessage(['shopLicense', 'ein']);
  assert.match(message, /Business\/shop license/);
  assert.match(message, /EIN verification \/ W-9/);
  assert.doesNotMatch(message, /shopLicense/);
  assert.equal(requiredDocumentLabel('workersComp'), "Workers' compensation certificate or exemption");
  assert.equal(missingDocumentsMessage([]), '');
});
