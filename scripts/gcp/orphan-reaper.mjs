import {execFileSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';

// Orphan reaper — extends the platform's self-healing/reclaim pattern
// (audit-cost-resources.mjs flags; this reaps the unambiguous class and
// lists everything else, forever, until a human decides).
//
// AUTO-REAPED (only when --apply is passed), all conditions required:
//   Disks: unattached (no users) AND name matches the machine-made JIT
//     pattern (jit-critical-* / elevate-runner-jit*) AND older than 1 day
//     AND not preserve-listed. These are leftovers of VMs that died before
//     their auto-delete ran — the zombie class the runner lanes hit.
//   Instances: TERMINATED for over 30 days AND every attached disk is
//     autoDelete (deleting the record takes its disks with it, creating no
//     new orphans) AND not preserve-listed.
// LISTED, NEVER REAPED (reported every run with age/size/reason):
//   every other unattached disk, every other terminated instance, every
//   RESERVED (unattached) static address, and anything preserve-listed.
// Preserve-listed = named by another lane's work or an open owner decision:
//   legacy83-* (a client's live site until her DNS flip), elevate-pbx*
//   (phone system), elevate-studio-browser-trial (preserved by the step-8
//   migration; deletion is owner decision D3), anything labelled
//   preserve=true or do-not-delete=true.
export const PROJECT = 'elegant-racer-299721';
export const PRESERVE_PATTERNS = [/^legacy83/, /^elevate-pbx/, /^elevate-studio-browser-trial$/];
export const JIT_DISK_PATTERN = /^(jit-critical-|elevate-runner-jit)/;
export const DISK_MIN_AGE_DAYS = 1;
export const INSTANCE_MIN_AGE_DAYS = 30;

const ageDays = (ts, now) => (now - Date.parse(ts)) / 86400000;

export function isPreserved(name, labels = {}) {
  return PRESERVE_PATTERNS.some(p => p.test(name)) || labels.preserve === 'true' || labels['do-not-delete'] === 'true';
}

export function planReap({disks = [], instances = [], addresses = []}, now = Date.now()) {
  const reapDisks = [], reapInstances = [], listed = [];
  for (const d of disks) {
    const item = {kind: 'disk', name: d.name, zone: d.zone, sizeGb: d.sizeGb, ageDays: Math.floor(ageDays(d.creationTimestamp, now))};
    const unattached = !(d.users && d.users.length);
    if (!unattached) continue;
    if (isPreserved(d.name, d.labels)) { listed.push({...item, reason: 'preserve-listed'}); continue; }
    if (JIT_DISK_PATTERN.test(d.name) && ageDays(d.creationTimestamp, now) > DISK_MIN_AGE_DAYS) reapDisks.push(item);
    else listed.push({...item, reason: 'unattached disk — ownership/retention unproven; decision list'});
  }
  for (const v of instances) {
    if (v.status !== 'TERMINATED') continue;
    const item = {kind: 'instance', name: v.name, zone: v.zone, ageDays: Math.floor(ageDays(v.creationTimestamp, now))};
    if (isPreserved(v.name, v.labels)) { listed.push({...item, reason: 'preserve-listed'}); continue; }
    const allAutoDelete = (v.disks || []).length > 0 && (v.disks || []).every(x => x.autoDelete);
    if (ageDays(v.creationTimestamp, now) > INSTANCE_MIN_AGE_DAYS && allAutoDelete) reapInstances.push(item);
    else listed.push({...item, reason: 'terminated instance — disks not all auto-delete, or too recent; decision list'});
  }
  for (const a of addresses) {
    if (a.status === 'RESERVED') listed.push({kind: 'address', name: a.name, region: a.region, reason: 'reserved (unattached) address — check dependency before release; decision list'});
  }
  return {reapDisks, reapInstances, listed};
}

const cli = args => execFileSync('gcloud', args, {encoding: 'utf8', timeout: 120000, maxBuffer: 64 * 1024 * 1024}).trim();
const json = args => JSON.parse(cli([...args, '--format=json']));
const leaf = u => typeof u === 'string' ? u.split('/').pop() : u;

export function readInventory() {
  const disks = json(['compute', 'disks', 'list', `--project=${PROJECT}`]).map(d => ({
    name: d.name, zone: leaf(d.zone), sizeGb: d.sizeGb, status: d.status,
    users: d.users || [], creationTimestamp: d.creationTimestamp, labels: d.labels || {},
  }));
  const instances = json(['compute', 'instances', 'list', `--project=${PROJECT}`]).map(v => ({
    name: v.name, zone: leaf(v.zone), status: v.status, creationTimestamp: v.creationTimestamp,
    labels: v.labels || {}, disks: (v.disks || []).map(x => ({autoDelete: !!x.autoDelete})),
  }));
  const addresses = json(['compute', 'addresses', 'list', `--project=${PROJECT}`]).map(a => ({name: a.name, region: leaf(a.region), status: a.status}));
  return {disks, instances, addresses};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const apply = process.argv.includes('--apply');
  const inv = readInventory();
  const plan = planReap(inv);
  const reaped = [];
  if (apply) {
    for (const d of plan.reapDisks) { cli(['compute', 'disks', 'delete', d.name, `--project=${PROJECT}`, `--zone=${d.zone}`, '--quiet']); reaped.push({kind: 'disk', name: d.name}); console.log(`REAPED disk ${d.name} (${d.sizeGb} GB, ${d.ageDays}d unattached JIT leftover)`); }
    for (const v of plan.reapInstances) { cli(['compute', 'instances', 'delete', v.name, `--project=${PROJECT}`, `--zone=${v.zone}`, '--quiet']); reaped.push({kind: 'instance', name: v.name}); console.log(`REAPED instance ${v.name} (terminated ${v.ageDays}d, disks auto-delete)`); }
  } else {
    for (const d of plan.reapDisks) console.log(`WOULD-REAP disk ${d.name} (${d.sizeGb} GB, ${d.ageDays}d)`);
    for (const v of plan.reapInstances) console.log(`WOULD-REAP instance ${v.name} (terminated ${v.ageDays}d)`);
  }
  for (const l of plan.listed) console.log(`LISTED ${l.kind} ${l.name} — ${l.reason}${l.sizeGb ? ` (${l.sizeGb} GB)` : ''}${l.ageDays !== undefined ? `, ${l.ageDays}d old` : ''}`);
  console.log(JSON.stringify({mode: apply ? 'apply' : 'report', reaped, wouldReap: apply ? [] : [...plan.reapDisks, ...plan.reapInstances], listed: plan.listed}, null, 1));
}
