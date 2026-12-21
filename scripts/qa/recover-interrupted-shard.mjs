import { execFileSync } from 'node:child_process';
import { appendFile, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { groups, openReceipts, repository, requireQaEnvironment } from './interrupted-shard-receipt.mjs';

const workflow = '.github/workflows/e2e-desktop-chrome.yml';
const syntheticWorkflow = '.github/workflows/application-snags-synthetic.yml';

export function recoveryPlan(run, jobs, {runId, attempt}) {
  const synthetic = run.path === syntheticWorkflow;
  const verifyOnly = synthetic && run.head_branch === 'stabilization/six-systems-20261213' &&
    run.event === 'workflow_dispatch';
  const trustedWorkflow = synthetic
    ? verifyOnly || (run.head_branch === 'main' && ['schedule','workflow_dispatch'].includes(run.event))
    : run.path === workflow && ['pull_request','workflow_dispatch'].includes(run.event);
  if (!/^[1-9]\d{0,17}$/.test(runId) || !/^[1-9]\d{0,5}$/.test(attempt) ||
      String(run.id) !== runId || String(run.run_attempt) !== attempt || !trustedWorkflow ||
      run.repository?.full_name !== repository || run.head_repository?.full_name !== repository ||
      run.status !== 'completed')
    throw Error('Unverified or nonterminal source browser attempt');
  const slots = new Set();
  const plan = [];
  for (const job of jobs) {
    const slot = synthetic
      ? (job.name === 'Per-role synthetic acceptance' ? 'snags' : undefined)
      : job.name === 'E2E apprenticeship authenticated' ? 'apprenticeship-authenticated' :
        /^E2E desktop-chrome shard ([1-4])\/4$/.exec(job.name)?.[1];
    if (!slot) continue;
    if (String(job.run_id) !== runId || String(job.run_attempt) !== attempt || job.status !== 'completed' || slots.has(slot))
      throw Error('Unverified or duplicate source shard');
    slots.add(slot);
    if (job.conclusion === 'skipped' && !verifyOnly) continue;
    if (!Array.isArray(job.steps)) throw Error('Source shard step evidence unavailable');
    const steps = job.steps;
    const names = [];
    for (const [name, group] of Object.entries(groups)) {
      if (synthetic && name === 'remaining') continue;
      const provision = steps.find(s => s.name === 'Provision disposable ' + group.label);
      if (verifyOnly) {
        const cleanup = steps.find(s => s.name === 'Clean up disposable ' + group.label);
        if (![provision, cleanup].every(step => step?.status === 'completed' && step.conclusion === 'success'))
          throw Error('Isolated synthetic run lacks verified cleanup; privileged recovery is main-only');
        continue;
      }
      if (!provision || provision.conclusion === 'skipped' || provision.status === 'pending' || provision.status === 'queued') continue;
      if (steps.find(s => s.name === 'Clean up disposable ' + group.label)?.conclusion === 'success') continue;
      names.push(name);
    }
    if (!names.length) continue;
    const checkpoint = steps.find(s => s.name === 'Save sealed QA teardown receipt before browser execution');
    plan.push({owner: runId + '-' + attempt + '-' + slot, names, hasReceipt: checkpoint?.conclusion === 'success'});
  }
  if (verifyOnly && !slots.has('snags')) throw Error('Missing isolated synthetic job');
  return plan;
}

async function github(endpoint, binary = false) {
  const maxAttempts = 3;
  for (let attempt = 1; ; attempt++) {
    let output;
    try {
      output = execFileSync('gh', ['api', 'repos/' + repository + '/' + endpoint, '--method', 'GET'], {
        maxBuffer: binary ? 131072 : 4194304,
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout: 20000,
        killSignal: 'SIGKILL',
      });
    } catch (error) {
      // GitHub CLI can include a signed artifact URL in stderr. Only report known error classes.
      const stderr = String(error.stderr ?? '');
      const status = /\(HTTP (\d{3})\)/.exec(stderr)?.[1];
      const timedOut = error.code === 'ETIMEDOUT';
      const interrupted = !status && /(?:^|:\s*)(?:EOF|unexpected EOF|connection reset by peer|i\/o timeout|TLS handshake timeout)\s*$/im.test(stderr);
      const reason = status ? 'HTTP ' + status : timedOut ? 'request timeout' : interrupted ? 'connection interrupted' : 'CLI failure';
      const retryable = timedOut || interrupted || ['408', '500', '502', '503', '504'].includes(status);
      if (!retryable || attempt === maxAttempts) {
        throw Error(`GitHub GET ${endpoint} failed (${reason}) after ${attempt} ${attempt === 1 ? 'attempt' : 'attempts'}`);
      }
      console.warn(`::warning::GitHub GET ${endpoint} failed (${reason}). Retrying.`);
      await delay(1000 * attempt);
      continue;
    }
    return binary ? output : JSON.parse(output);
  }
}

async function recover({owner,names,hasReceipt}, artifacts, env) {
  if (!hasReceipt) throw Error('Source runner did not confirm a saved receipt');
  const matches = artifacts.filter(a => a.name === 'qa-cleanup-' + owner && !a.expired);
  if (matches.length !== 1 || !Number.isSafeInteger(matches[0].id) || matches[0].size_in_bytes > 65536)
    throw Error('Missing, ambiguous or oversized source receipt artifact');
  const zip = await github('actions/artifacts/' + matches[0].id + '/zip', true);
  // Read exactly one bounded member in memory. Never unpack paths from a PR artifact.
  const sealed = execFileSync('python3',['-c',[
    'import io,sys,zipfile',
    'with zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read())) as z:',
    ' members=z.infolist()',
    ' if len(members)!=1 or members[0].filename!="qa-cleanup-receipt.bin" or not 28<members[0].file_size<=32800: raise ValueError("Invalid sealed receipt member")',
    ' sys.stdout.buffer.write(z.read(members[0]))',
  ].join('\n')],{input:zip,maxBuffer:32800});
  const states = openReceipts(owner,sealed,env.SUPABASE_SERVICE_ROLE_KEY);
  const temp = await mkdtemp(join(env.RUNNER_TEMP,'qa-shard-teardown-'));
  const paths = {
    QA_E2E_STATE_PATH: join(temp,groups.apprenticeship.file),
    QA_PORTAL_E2E_STATE_PATH: join(temp,groups.learner.file),
    QA_REMAINING_PORTAL_E2E_STATE_PATH: join(temp,groups.remaining.file),
  };
  const childEnv = { ...env, ...paths, QA_PORTAL_E2E_RUN_ID: owner, QA_SEALED_RECOVERY_OWNER: owner };
  delete childEnv.GH_TOKEN;
  let failed = false;
  try {
    for (const name of names) {
      try {
        if (states[name]?.runId !== owner) throw Error('Mismatched receipt group');
        await writeFile(join(temp,groups[name].file),JSON.stringify(states[name]),{flag:'wx',mode:0o600});
        execFileSync(process.execPath,['scripts/qa/' + groups[name].script,'cleanup'],{env:childEnv,stdio:['ignore','inherit','inherit']});
      } catch {
        console.error('::error::Owner-verified teardown did not finish for ' + owner + ' (' + name + ')');
        failed = true;
      }
    }
  } finally {
    await rm(temp,{recursive:true,force:true});
  }
  if (failed) throw Error('Exact-run teardown remains incomplete');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const env = process.env;
  const runId = env.SOURCE_RUN_ID;
  const attempt = env.SOURCE_ATTEMPT;
  if (!/^[1-9]\d{0,17}$/.test(runId) || !/^[1-9]\d{0,5}$/.test(attempt)) throw Error('Invalid source run');
  const endpoint = 'actions/runs/' + runId + '/attempts/' + attempt;
  const run = await github(endpoint);
  const jobPage = await github(endpoint + '/jobs?per_page=100');
  if (!Array.isArray(jobPage.jobs) || jobPage.total_count !== jobPage.jobs.length) throw Error('Incomplete source job inventory');
  const plan = recoveryPlan(run,jobPage.jobs,{runId,attempt});
  if (process.argv[2] === 'plan') {
    await appendFile(env.GITHUB_OUTPUT,'needed=' + plan.some(item=>item.hasReceipt) + '\n');
    if (plan.some(item=>!item.hasReceipt)) {
      for (const item of plan.filter(item=>!item.hasReceipt)) console.error('::error::Missing original teardown receipt for ' + item.owner);
      await appendFile(env.GITHUB_OUTPUT,'missing=true\n');
    }
  } else if (process.argv[2] === 'recover') {
    requireQaEnvironment(env);
    const artifacts = [];
    for (let page=1; page<=10; page++) {
      const batch = await github('actions/runs/' + runId + '/artifacts?per_page=100&page=' + page);
      artifacts.push(...batch.artifacts);
      if (artifacts.length === batch.total_count) break;
      if (page === 10 || batch.artifacts.length < 100) throw Error('Incomplete source artifact inventory');
    }
    let failed = false;
    for (const item of plan.filter(row=>row.hasReceipt)) {
      try { await recover(item,artifacts,env); }
      catch (error) { console.error('::error::' + item.owner + ': ' + error.message); failed = true; }
    }
    if (failed) process.exitCode = 1;
  } else throw Error('Unknown QA recovery action');
}
