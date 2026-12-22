import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, it } from 'vitest';

it('loads the shared HVAC contract in native Node before browser test discovery', () => {
  const source = pathToFileURL(resolve('lib/lms/hvac-workbook-contract.ts')).href;
  const result = spawnSync(process.execPath, [
    '--experimental-strip-types', '--input-type=module', '-e',
    `const contract = await import(${JSON.stringify(source)}); console.log(contract.HVAC_WORKBOOK_SECTIONS);`,
  ], { encoding: 'utf8', timeout: 10_000 });
  expect(result.status, result.stderr).toBe(0);
  expect(result.stdout.trim()).toBe('17');
});
