import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

test('Program Holder onboarding uses the canonical document checklist', async () => {
  const source = await readFile(
    new URL('../lib/program-holder/onboarding-status.ts', import.meta.url),
    'utf8',
  );

  assert.match(source, /requiredProgramHolderDocuments\(isHvac, features\)/);
  assert.match(source, /program_holder_programs/);
  assert.doesNotMatch(source, /document_type === 'business_license'/);
  assert.doesNotMatch(source, /document_type === 'insurance'/);
});
