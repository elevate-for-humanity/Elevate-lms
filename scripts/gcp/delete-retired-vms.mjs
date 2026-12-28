import {execFileSync} from 'node:child_process';
import {readdirSync, readFileSync} from 'node:fs';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';

// Owner decisions D2, D3, D4 (approved 2026-12-26) — delete three retired
// Compute Engine VMs whose work has moved elsewhere. Each item is verified
// against live state before anything is deleted (exact name, exactly one
// instance, expected machine type, expected status where the decision
// names one), its attached disks are recorded first, and every deletion
// is read back. Items are independent: one item's failure is reported by
// name and does not stop the others.
//
//   D2  elevate-studio-browser (e2-standard-2) — the legacy browser
//       server. Its job moved to the Cloud Run backend on 2026-12-25
//       (step-8 migration, health 200); VM + disks were preserved only
//       as a precaution. Delete the VM and its boot disk.
//   D3  elevate-studio-browser-trial (e2-standard-2, TERMINATED) — the
//       step-8 trial, preserved by that migration. Delete the VM and its
//       preserved disk.
//   D4  elevate-marketing-release-runner (e2-standard-4) — a standing
//       release runner billing 24/7 beside the self-creating JIT fleet.
//       Precondition, checked in this run against the checked-out repo:
//       no live workflow still targets it by name (a `runs-on` selecting
//       it). Conditional references that merely react to running on it
//       are recorded in the result, not treated as targeting.
export const PROJECT = 'elegant-racer-299721';
export const ITEMS = [
  {decision: 'D2', name: 'elevate-studio-browser', machineType: 'e2-standard-2'},
  {decision: 'D3', name: 'elevate-studio-browser-trial', machineType: 'e2-standard-2', expectStatus: 'TERMINATED'},
  {decision: 'D4', name: 'elevate-marketing-release-runner', machineType: 'e2-standard-4', workflowNameCheck: true},
];

const leaf = u => typeof u === 'string' ? u.split('/').pop() : u;

// files: [{file, content}] — the workflow files of the checked-out repo.
export function planWorkflowNameCheck(files, name) {
  const targeting = [], references = [];
  for (const {file, content} of files) {
    const lines = String(content).split('\n');
    let inRunsOnBlock = 0;
    lines.forEach((line, i) => {
      if (line.includes(name)) references.push({file, line: i + 1});
      if (/runs-on\s*:/.test(line)) {
        if (line.includes(name)) targeting.push({file, line: i + 1});
        inRunsOnBlock = 4;
      } else if (inRunsOnBlock > 0) {
        if (line.includes(name) && /^\s*-\s/.test(line)) targeting.push({file, line: i + 1});
        if (line.trim() && !/^\s*-/.test(line) && !line.includes('[')) inRunsOnBlock = 0;
        inRunsOnBlock--;
      }
    });
  }
  return {targeting, references};
}

export function workflowFiles(repoRoot) {
  const dir = join(repoRoot, '.github', 'workflows');
  return readdirSync(dir)
    .filter(f => /\.ya?ml$/.test(f))
    .map(f => ({file: '.github/workflows/' + f, content: readFileSync(join(dir, f), 'utf8')}));
}

const cli = args => execFileSync('gcloud', args, {encoding: 'utf8', timeout: 180000, maxBuffer: 64 * 1024 * 1024}).trim();
const json = args => JSON.parse(cli([...args, '--format=json']));
const tryJson = args => { try { return json(args); } catch { return null; } };

function listInstances() {
  return json(['compute', 'instances', 'list', `--project=${PROJECT}`]);
}

export function deleteRetiredVm(item, repoRoot = process.cwd()) {
  const result = {decision: item.decision, name: item.name};
  const matches = listInstances().filter(v => v.name === item.name);
  if (!matches.length) return {...result, status: 'already_absent', verified: true};
  if (matches.length > 1) return {...result, status: 'failed', reason: 'NAME_NOT_UNIQUE'};
  const instance = matches[0];
  const zone = leaf(instance.zone);
  result.zone = zone;
  result.priorStatus = instance.status;
  if (!leaf(instance.machineType || '').endsWith(item.machineType)) return {...result, status: 'failed', reason: 'MACHINE_TYPE_MISMATCH', observedMachineType: leaf(instance.machineType || '')};
  if (item.expectStatus && instance.status !== item.expectStatus) return {...result, status: 'failed', reason: 'STATUS_MISMATCH', observedStatus: instance.status};
  if (item.workflowNameCheck) {
    const check = planWorkflowNameCheck(workflowFiles(repoRoot), item.name);
    result.workflowReferences = check.references;
    if (check.targeting.length) return {...result, status: 'failed', reason: 'WORKFLOW_STILL_TARGETS_BY_NAME', targeting: check.targeting};
    result.workflowTargeting = 'none';
  }
  const disks = (instance.disks || []).map(d => ({name: leaf(d.source), boot: !!d.boot, autoDelete: !!d.autoDelete, zone}));
  result.disksRecorded = disks;
  cli(['compute', 'instances', 'delete', item.name, `--project=${PROJECT}`, `--zone=${zone}`, '--quiet']);
  if (listInstances().some(v => v.name === item.name)) return {...result, status: 'failed', reason: 'INSTANCE_DELETE_READBACK_FAILED'};
  result.instanceDeleted = true;
  const disksDeleted = [], disksRetained = [];
  for (const disk of disks) {
    const after = tryJson(['compute', 'disks', 'describe', disk.name, `--project=${PROJECT}`, `--zone=${zone}`]);
    if (!after) { disksDeleted.push({name: disk.name, via: 'instance_delete'}); continue; }
    if ((after.users || []).length) { disksRetained.push({name: disk.name, reason: 'disk_still_attached_elsewhere'}); continue; }
    cli(['compute', 'disks', 'delete', disk.name, `--project=${PROJECT}`, `--zone=${zone}`, '--quiet']);
    if (tryJson(['compute', 'disks', 'describe', disk.name, `--project=${PROJECT}`, `--zone=${zone}`])) return {...result, status: 'failed', reason: 'DISK_DELETE_READBACK_FAILED', disk: disk.name, disksDeleted};
    disksDeleted.push({name: disk.name, via: 'explicit_delete'});
  }
  result.disksDeleted = disksDeleted;
  if (disksRetained.length) return {...result, status: 'failed', reason: 'DISKS_RETAINED', disksRetained};
  return {...result, status: 'deleted', verified: true};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const results = [];
  for (const item of ITEMS) {
    try { results.push(deleteRetiredVm(item)); }
    catch (error) { results.push({decision: item.decision, name: item.name, status: 'failed', reason: 'EXECUTION_ERROR', detail: String(error.message || error).slice(0, 200)}); }
    console.log(JSON.stringify(results[results.length - 1]));
  }
  console.log(JSON.stringify({results}, null, 1));
  if (results.some(r => r.status === 'failed')) process.exit(1);
}
