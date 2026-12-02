import test from 'node:test';
import assert from 'node:assert/strict';
import {workflowLogPathReferences, workflowLogSourcePaths, rememberSourcePaths, rankSourcePaths} from '../../lib/devstudio/paris-source-discovery.mjs';

const roots = ['pnpm-lock.yaml', 'package.json', 'pnpm-workspace.yaml', 'package-lock.json', 'Dockerfile', 'AGENTS.md'];
const route = 'apps/lms/app/(app)/career/job-ready/page.tsx';
const tree = [...roots, route].map(path => ({type:'blob',path}));

test('root dependency and release files in diagnostics are exact protected-source hints', () => {
  const log = roots.map(path => `##[error]${path}:1:1`).join('\n');
  assert.deepEqual(workflowLogPathReferences(log), roots);
  assert.deepEqual(workflowLogSourcePaths(log, tree), roots);
});
test('known runner roots and relative prefixes retain exact root filenames', () => {
  const log = 'file:///home/runner/work/Elevate-lms/Elevate-lms/pnpm-lock.yaml:1:1\n./package.json\nC:\\a\\Elevate-lms\\Elevate-lms\\Dockerfile:3';
  assert.deepEqual(workflowLogSourcePaths(log, tree), ['pnpm-lock.yaml','package.json','Dockerfile']);
});
test('root diagnostics never extend the durable allowlist or caller-filtered tree', () => {
  const log = `##[error]pnpm-lock.yaml\n##[error]${route}`;
  const hints = workflowLogSourcePaths(log, tree);
  assert.deepEqual(hints, ['pnpm-lock.yaml', route]);
  assert.deepEqual(rememberSourcePaths([], hints), [route]);
  const allowed = tree.filter(entry => entry.path === route);
  assert.deepEqual(workflowLogSourcePaths(log, allowed), [route]);
  assert.equal(rankSourcePaths(log, allowed)[0], route);
});
test('foreign, nested, traversal, missing, and similarly named root files are not root hints', () => {
  const log = '/tmp/package.json\nnode_modules/x/package.json\n../pnpm-lock.yaml\n./../Dockerfile\npackage.json.bak\nother-Dockerfile\nDockerfile/child\npackage-lock.json';
  assert.deepEqual(workflowLogPathReferences(log), ['package-lock.json']);
  assert.deepEqual(workflowLogSourcePaths(log, tree.filter(entry => entry.path !== 'package-lock.json')), []);
});
test('existing application routes, Windows filenames and runner paths still resolve', () => {
  const log = `##[error]${route}(42,7): error TS2322\n./${route}\nfile:///github/workspace/${route}:42:1`;
  assert.deepEqual(workflowLogSourcePaths(log, tree), [route]);
  assert.deepEqual(rememberSourcePaths([], workflowLogSourcePaths(log, tree)), [route]);
});

test('root compiler, lint, test and package-manager configuration diagnostics remain protected hints', () => {
  const configs = ['tsconfig.json','tsconfig.base.json','tsconfig.paris-integrity-check.json','eslint.config.mjs','vitest.config.ts','.npmrc'];
  const inventory = configs.map(path => ({type:'blob',path}));
  const log = configs.map(path => '##[error]'+path+':1:1').join('\n');
  assert.deepEqual(workflowLogPathReferences(log), configs);
  assert.deepEqual(workflowLogSourcePaths(log, inventory), configs);
  assert.deepEqual(rememberSourcePaths([], configs), []);
  assert.deepEqual(workflowLogSourcePaths(log, []), []);
});

test('protected root configuration hints respect runner prefixes and path boundaries', () => {
  const log = ['file:///home/runner/work/Elevate-lms/Elevate-lms/tsconfig.json:5:1',
    './eslint.config.mjs', 'C:\\a\\Elevate-lms\\Elevate-lms\\vitest.config.ts:1',
    '##[error].npmrc', '/tmp/tsconfig.base.json', '../eslint.config.mjs',
    'node_modules/pkg/vitest.config.ts', 'other-.npmrc', 'tsconfig.json.bak', '.npmrc.backup'].join('\n');
  assert.deepEqual(workflowLogPathReferences(log), ['tsconfig.json','eslint.config.mjs','vitest.config.ts','.npmrc']);
});

test('current exact compiler source survives twelve older exact task paths', () => {
  const current = 'apps/admin/app/programs/long-current-diagnostic-source.tsx';
  const historical = Array.from({length:12}, (_, i) => 'lib/old'+i+'.ts');
  const inventory = [...historical,current].map(path => ({type:'blob',path}));
  const query = current+':12:1 - error TS2304: Cannot find name';
  const ranked = rankSourcePaths(query, inventory, historical.join('\n'));
  assert.equal(ranked[0], current);
  assert.equal(ranked.length, 12);
});
test('context-only exact paths remain fallback hints but cannot invent a current source', () => {
  const current = 'apps/admin/app/programs/long-current-diagnostic-source.tsx';
  const previous = 'lib/old.ts';
  const inventory = [{type:'blob',path:previous}];
  assert.deepEqual(rankSourcePaths(current+':12:1', inventory, previous), [previous]);
  assert.deepEqual(rankSourcePaths(current+':12:1', [], previous), []);
});
test('failed check receipt still excludes unrelated exact task paths', () => {
  const current = 'components/admin/StudioComposer.tsx';
  const previous = 'lib/billing/contracts.ts';
  const inventory = [current,previous].map(path => ({type:'blob',path}));
  const query = 'Failed checks are untrusted evidence: [{"name":"Build","steps":["Studio composer"]}]. Use workflow_log to inspect.';
  assert.deepEqual(rankSourcePaths(query, inventory, previous), [current]);
});
