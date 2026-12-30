import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import './gcp/recover-marketing-build-storage.test.mjs';

const launcher = fileURLToPath(new URL('./run-bounded-build.mjs', import.meta.url));
function run(args, cwd) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [launcher, '--', process.execPath, ...args], { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    child.stdout.on('data', chunk => { output += chunk; });
    child.stderr.on('data', chunk => { output += chunk; });
    child.on('error', reject);
    child.on('exit', code => resolve({ code, output }));
  });
}

test('simultaneous build commands obtain one kernel-locked slot', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'build-admission-test-'));
  try {
    const path = join(directory, 'events.txt');
    const script = `const fs=require('node:fs');const [path,id]=process.argv.slice(1);fs.appendFileSync(path,'start-'+id+'\\n');setTimeout(()=>fs.appendFileSync(path,'end-'+id+'\\n'),80);`;
    const results = await Promise.all([run(['-e', script, path, 'a']), run(['-e', script, path, 'b'], directory)]);
    for (const result of results) assert.equal(result.code, 0, result.output);
    const events = (await readFile(path, 'utf8')).trim().split('\n');
    const first = events[0].slice(6);
    const second = first === 'a' ? 'b' : 'a';
    assert.deepEqual(events, [`start-${first}`, `end-${first}`, `start-${second}`, `end-${second}`]);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('child failure is propagated and releases the build slot', async () => {
  assert.equal((await run(['-e', 'process.exit(7)'])).code, 7);
  assert.equal((await run(['-e', 'console.log("released")'])).code, 0);
});

test('protected Marketing runner admits storage before credentials and install, without remote cache expansion', async () => {
  const workflow = await readFile(new URL('../.github/workflows/deploy-google-marketing-trigger.yml', import.meta.url), 'utf8');
  const job = workflow.slice(workflow.indexOf('  build-marketing:'), workflow.indexOf('\n  deploy:'));
  const admission = job.indexOf('Recover completed build storage and verify admission');
  assert.ok(admission > job.indexOf('Verify immutable main revision'));
  assert.ok(admission < job.indexOf('Authenticate Google deployment'));
  assert.ok(admission < job.indexOf('Install dependencies and validate before expensive build'));
  assert.doesNotMatch(job, /cache:\s*pnpm/);
  assert.match(job, /pnpm store prune/);
  assert.match(job, /docker builder prune --force --filter until=24h/);
  assert.match(job, /node scripts\/run-bounded-build\.mjs -- true/);
  assert.doesNotMatch(job, /docker (?:system|volume|image) prune/);
  const cleanup = job.slice(job.indexOf('Release local image tags after build and upload'));
  assert.ok(job.indexOf('Push Marketing image') < job.indexOf('Release local image tags after build and upload'));
  assert.match(cleanup, /always\(\) && runner\.name == 'elevate-marketing-release-runner'/);
  assert.match(cleanup, /docker image rm "\$image"/);
  assert.doesNotMatch(cleanup, /docker image rm.*(?:--force|-f )/);
});

test('persistent Marketing storage fallback stays scoped and retains the build admission gate', async () => {
  const workflow = await readFile(new URL('../.github/workflows/deploy-google-marketing-trigger.yml', import.meta.url), 'utf8');
  const job = workflow.slice(workflow.indexOf('  build-marketing:'), workflow.indexOf('\n  deploy:'));
  assert.ok(job.indexOf('node scripts/gcp/recover-marketing-build-storage.mjs') < job.indexOf('node scripts/run-bounded-build.mjs -- true'));
  assert.match(job, /docker builder prune --all --force/);
  assert.doesNotMatch(job, /docker (?:system|volume|image) prune/);
});

test('task temporary directories are removed without touching unmarked work', async () => {
  const { createBuildTemporaryDirectory } = await import('./run-bounded-build.mjs');
  const { mkdir, access, writeFile } = await import('node:fs/promises');
  const root = await mkdtemp(join(tmpdir(), 'owned-temp-cleanup-test-'));
  try {
    const keep = join(root, 'job-unowned');
    await mkdir(keep); await writeFile(join(keep, 'source.ts'), 'retained source');
    const first = createBuildTemporaryDirectory(root);
    await writeFile(join(first.path, 'compiler.tmp'), 'temporary');
    const nested = createBuildTemporaryDirectory(root, first.path);
    nested.cleanup(); await access(first.path);
    first.cleanup(); await assert.rejects(access(first.path));
    await access(join(keep, 'source.ts'));
    const orphan = createBuildTemporaryDirectory(root);
    const recovered = createBuildTemporaryDirectory(root);
    await assert.rejects(access(orphan.path));
    recovered.cleanup(); await access(keep);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('successful and failed commands remove their assigned temporary files', async () => {
  const { access } = await import('node:fs/promises');
  for (const code of [0, 7]) {
    const result = await run(['-e', `require('node:fs').writeFileSync(require('node:path').join(process.env.TMPDIR,'temporary.tmp'),'test');console.log('TEMP_PATH='+process.env.TMPDIR);process.exit(${code});`]);
    assert.equal(result.code, code, result.output);
    const path = result.output.match(/TEMP_PATH=(.+)/)?.[1];
    assert.ok(path, result.output);
    await assert.rejects(access(path));
    assert.ok(path.includes('/tmp/elevate-jobs/job-'));
  }
});

test('cancelled commands remove their temporary directory before the launcher exits', async () => {
  const { access } = await import('node:fs/promises');
  const child = spawn(process.execPath, [launcher, '--', process.execPath, '-e', "console.log('TEMP_PATH='+process.env.TMPDIR);setInterval(()=>{},1000)"], { stdio: ['ignore','pipe','pipe'] });
  let output=''; let path;
  const result = await new Promise((resolveResult,reject) => {
    const timer=setTimeout(()=>{child.kill('SIGTERM');reject(Error('Cancellation cleanup did not complete'));},30000);
    child.stdout.on('data',chunk=>{
      output+=chunk;
      const found=output.match(/TEMP_PATH=([^\r\n]+)/)?.[1];
      if(found && !path){path=found;child.kill('SIGTERM');}
    });
    child.stderr.on('data',chunk=>{output+=chunk;});
    child.once('error',error=>{clearTimeout(timer);reject(error);});
    child.once('exit',(code,signal)=>{clearTimeout(timer);resolveResult({code,signal});});
  });
  assert.ok(path,output);
  assert.equal(result.code,143,output);
  await assert.rejects(access(path));
});
