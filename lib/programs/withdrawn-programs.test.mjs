import test from 'node:test';
import assert from 'node:assert/strict';
import {isWithdrawnProgram, isWithdrawnProgramRequest} from './withdrawn-programs.mjs';
test('bookkeeping was reinstated by the owner and is reachable through details and enrollment', () => {
  for (const slug of ['bookkeeping','bookkeeping-quickbooks','bookkeeping-fundamentals','elevate-bookkeeping-financial-accounting']) {
    assert.equal(isWithdrawnProgram(slug),false);
    assert.equal(isWithdrawnProgramRequest('/programs/'+slug+'/apply',null),false);
    assert.equal(isWithdrawnProgramRequest('/apply/student',slug),false);
  }
  assert.equal(isWithdrawnProgramRequest('/programs/bookkeeping',null),false);
  assert.equal(isWithdrawnProgramRequest('/enroll/bd503ebf-d8e1-4c79-9efe-a72c001589b4',null),false);
});
test('the separate financial-literacy pathway entry remains withdrawn', () => {
  assert.equal(isWithdrawnProgram('financial-literacy'),true);
  assert.equal(isWithdrawnProgramRequest('/programs/financial-literacy/apply',null),true);
  assert.equal(isWithdrawnProgramRequest('/apply/student','financial-literacy'),true);
});
test('other programs and private operational records remain available', () => {
  assert.equal(isWithdrawnProgramRequest('/programs/business-administration',null),false);
  assert.equal(isWithdrawnProgramRequest('/admin/programs/bookkeeping',null),false);
  assert.equal(isWithdrawnProgramRequest('/programs',null),false);
});
