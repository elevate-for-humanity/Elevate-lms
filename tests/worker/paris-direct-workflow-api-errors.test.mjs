import test from 'node:test';
import assert from 'node:assert/strict';
import {isMissingWorkflowApiError} from '../../lib/devstudio/paris-workflow-target.mjs';

test('direct workflow lookup and planner use explicit HTTP missing evidence only',()=>{
  assert.equal(isMissingWorkflowApiError(Error('GitHub API 404 for /actions/runs/123')),true);
  assert.equal(isMissingWorkflowApiError(Error('GitHub API 404')),true);
  for(const message of ['GitHub API 403: resource not found','GitHub API 429: upstream 404','GitHub API 500: route not found','network route not found','GitHub API 4040','timeout 404']) {
    assert.equal(isMissingWorkflowApiError(Error(message)),false);
  }
});
