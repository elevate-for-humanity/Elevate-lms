#!/usr/bin/env node
import {execFileSync} from 'node:child_process';
import {setTimeout as sleep} from 'node:timers/promises';
import {pathToFileURL} from 'node:url';

const repo = 'elevate-for-humanity/Elevate-lms';
const workflow = 'application-snags-synthetic.yml';
const route = 'actions/workflows/' + workflow;

function github(path, body) {
  const args = ['api', '--hostname', 'github.com', 'repos/' + repo + '/' + path,
    '-H', 'X-GitHub-Api-Version: 2026-03-10'];
  if (body) args.push('--method', 'POST', '--input', '-');
  const output = execFileSync('gh', args, {
    encoding: 'utf8', timeout: 15000, maxBuffer: 8 * 1024 * 1024,
    stdio: ['pipe', 'pipe', 'pipe'], input: body && JSON.stringify(body),
  }).trim();
  return output ? JSON.parse(output) : null;
}

export async function dispatchApplicationSnags({pr, branch, sha}, {api = github, wait = sleep} = {}) {
  if (!Number.isSafeInteger(pr) || pr < 1 || !/^[a-f0-9]{40}$/.test(sha) ||
      !/^stabilization\/[a-zA-Z0-9_-]+(?:[./][a-zA-Z0-9_-]+)*$/.test(branch)) {
    throw Error('Expected a PR number, stabilization branch and full lowercase commit SHA');
  }
  const pull = await api('pulls/' + pr);
  if (pull?.number !== pr || pull.state !== 'open' || pull.base?.repo?.full_name !== repo ||
      pull.base.ref !== 'main' || pull.head?.repo?.full_name !== repo ||
      pull.head.ref !== branch || pull.head.sha !== sha) {
    throw Error('PR is closed, remote head changed or the repository does not match');
  }
  function matches(run) {
    return Number.isSafeInteger(run?.id) && run.id > 0 &&
      run.path === '.github/workflows/' + workflow && run.event === 'workflow_dispatch' &&
      run.head_branch === branch && run.head_sha === sha && run.head_repository?.full_name === repo;
  }
  async function inventory() {
    const path = route + '/runs?event=workflow_dispatch&per_page=100&branch=' +
      encodeURIComponent(branch) + '&head_sha=' + sha;
    const page = await api(path);
    if (!Array.isArray(page?.workflow_runs) || page.total_count !== page.workflow_runs.length ||
        !page.workflow_runs.every(matches)) throw Error('Incomplete or inconsistent run inventory');
    return page.workflow_runs;
  }
  function receipt(run, status) {
    return {status, branch, sha, runId: run.id, runStatus: run.status, conclusion: run.conclusion,
      url: 'https://github.com/' + repo + '/actions/runs/' + run.id};
  }
  const before = await inventory();
  const active = before.find(run => run.status !== 'completed');
  if (active) return receipt(active, 'already_active');
  const ref = await api('git/ref/heads/' + branch);
  if (ref?.ref !== 'refs/heads/' + branch || ref.object?.type !== 'commit' || ref.object.sha !== sha) {
    throw Error('Remote branch advanced before dispatch');
  }

  // Submit once. An interrupted POST may have been accepted. Poll the
  // returned run ID or reconcile a single new run after an empty response.
  let runId;
  try {
    const response = await api(route + '/dispatches', {ref: branch, inputs: {expected_sha: sha}});
    runId = response?.workflow_run_id;
  } catch {
    // Never retry the write, even after a network timeout.
  }
  const known = new Set(before.map(run => run.id));
  for (let attempt = 0; attempt < 6; attempt++) {
    if (attempt) await wait(3000);
    try {
      if (Number.isSafeInteger(runId) && runId > 0) {
        const run = await api('actions/runs/' + runId);
        if (run?.id !== runId || !matches(run) || known.has(runId)) break;
        return receipt(run, 'dispatched');
      }
      const added = (await inventory()).filter(run => !known.has(run.id));
      if (added.length > 1) break;
      if (added.length === 1) return receipt(added[0], 'observed_after_request');
    } catch {
      // The run may not be visible to the read API immediately.
    }
  }
  return {status: 'uncertain', branch, sha, runId: Number.isSafeInteger(runId) ? runId : null,
    action: 'Check GitHub Actions for the exact revision before any retry'};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [number, branch, sha] = process.argv.slice(2);
  try {
    if (process.argv.length !== 5 || !/^[1-9]\d*$/.test(number)) throw Error();
    const result = await dispatchApplicationSnags({pr: Number(number), branch, sha});
    console.log(JSON.stringify(result));
    if (result.status === 'uncertain') process.exitCode = 2;
  } catch {
    console.error('Usage: node scripts/qa/dispatch-application-snags.mjs <PR> <stabilization/branch> <40-character-sha>. Check the open PR, exact remote head and gh access.');
    process.exitCode = 1;
  }
}
