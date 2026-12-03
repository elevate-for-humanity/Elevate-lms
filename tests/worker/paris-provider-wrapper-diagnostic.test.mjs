import test from 'node:test';
import assert from 'node:assert/strict';
import { describeParisPhaseFailure } from '../../lib/devstudio/paris-phase-error.mjs';

test('canonical AI service wrapper preserves provider attribution for HTTP 502', () => {
  const failure = describeParisPhaseFailure(new Error(
    'PARIS_PATCH_FAILED: Configured AI provider "elevate" failed; repair that provider before retrying: Elevate LLM worker HTTP 502: request failed'));
  assert.equal(failure.errorCode, 'PARIS_PROVIDER_TRANSPORT_FAILURE');
  assert.equal(failure.status, 503);
});

test('canonical AI service wrapper preserves provider attribution for HTTP 429', () => {
  const failure = describeParisPhaseFailure(new Error(
    'Configured AI provider "elevate" failed; repair that provider before retrying: Elevate LLM worker HTTP 429: request failed'));
  assert.equal(failure.errorCode, 'PARIS_PROVIDER_TRANSPORT_FAILURE');
  assert.equal(failure.status, 503);
});

test('unattributed transport and provider authentication failures remain distinct', () => {
  assert.equal(describeParisPhaseFailure(new Error('fetch failed: HTTP 502')).errorCode,
    'PARIS_UPSTREAM_TRANSPORT_UNATTRIBUTED');
  assert.equal(describeParisPhaseFailure(new Error(
    'Configured AI provider "elevate" failed; repair that provider before retrying: Elevate LLM worker HTTP 401')).errorCode,
    'PARIS_REPAIR_PHASE_FAILED');
});
