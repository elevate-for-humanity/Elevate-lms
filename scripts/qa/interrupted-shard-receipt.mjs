import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export const qaOrigin = 'https://isdgjcdabhxxozarmxta.supabase.co';
export const repository = 'elevate-for-humanity/Elevate-lms';
export const groups = {
  apprenticeship: { label: 'Apprentice and Host Shop QA identities', file: '.qa-apprenticeship-e2e-state.json', script: 'provision-apprenticeship-e2e.mjs' },
  learner: { label: 'Learner and Program Holder QA identities', file: '.qa-learner-program-holder-e2e-state.json', script: 'provision-learner-program-holder-e2e.mjs' },
  remaining: { label: 'Employer, Instructor, Staff, Case Manager and Admin QA identities', file: '.qa-remaining-portal-e2e-state.json', script: 'provision-remaining-portal-e2e.mjs' },
};
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const uuidFields = new Set('id qaProgramId holderId holderProgramId hvacEnrollmentId holderEnrollmentId apprenticeEnrollmentId enrollmentId partnerId shopId hostShopId placementId employerId documentId applicationId'.split(' '));
const objectFields = new Set(['learner','programHolder','holderStudent','apprentice','host','approver']);
const kinds = new Set(['admin','employer','instructor','staff','case-manager','holder-active-student','holder-completed-student']);
const roles = new Set(['admin','employer','instructor','staff','case_manager']);
const maxPayload = 32768;

function ownerContext(owner) {
  if (!/^[1-9]\d{0,17}-[1-9]\d{0,5}-(?:[1-4]|apprenticeship-authenticated|snags)$/.test(owner))
    throw Error('Invalid browser shard owner');
  return Buffer.from(JSON.stringify([1,repository,qaOrigin,owner]));
}

function receiptGroupsForOwner(owner) {
  ownerContext(owner);
  if (owner.endsWith('-snags')) return ['apprenticeship','learner'];
  if (owner.endsWith('-apprenticeship-authenticated')) return ['apprenticeship','remaining'];
  return Object.keys(groups);
}

function projectState(state, owner, group) {
  // Permit only the fields and formats consumed by the three cleanup handlers.
  // A new fixture shape must never silently export a credential or lose an ID.
  function project(obj, depth) {
    if (depth > 2 || !obj || typeof obj !== 'object' || Array.isArray(obj))
      throw Error('Invalid QA receipt structure');
    const result = {};
    for (const [key, value] of Object.entries(obj)) {
      if (key === 'password') continue;
      if (uuidFields.has(key) && (value === null || (typeof value === 'string' && uuid.test(value)))) result[key] = value;
      else if (key === 'runId' && value === owner) result[key] = value;
      else if (key === 'marker' && ['qa-e2e-' + owner,'qa-portal-e2e-' + owner].includes(value)) result[key] = value;
      else if (key === 'email' && typeof value === 'string' && new RegExp('^qa-(?:portal-)?e2e-' + owner + '-(?:learner|program-holder|holder-student|apprentice|host|approver|admin|employer|instructor|staff|case-manager|holder-active-student|holder-completed-student)@qa\\.invalid$').test(value)) result[key] = value;
      else if ((key === 'kind' && kinds.has(value)) || (key === 'role' && roles.has(value))) result[key] = value;
      else if (key === 'objectPath' && typeof obj.id === 'string' && uuid.test(obj.id) && value === obj.id + '/qa/' + owner + '.pdf') result[key] = value;
      else if (objectFields.has(key)) result[key] = value === null ? null : project(value, depth + 1);
      else if ((key === 'users' || key === 'holderRoster') && Array.isArray(value) && value.length <= 5)
        result[key] = value.map(item => project(item, depth + 1));
      else throw Error('Unrecognized or unbound QA fixture receipt field');
    }
    return result;
  }
  if (!state || state.runId !== owner) throw Error('Mismatched QA fixture owner');
  const clean = project(state, 0);
  const validId = value => typeof value === 'string' && uuid.test(value);
  const complete = group === 'apprenticeship'
    ? clean.marker === 'qa-e2e-' + owner && [clean.host?.id, clean.apprentice?.id, clean.partnerId,
        clean.shopId, clean.hostShopId, clean.enrollmentId, clean.placementId].every(validId)
    : group === 'learner'
      ? clean.marker === 'qa-portal-e2e-' + owner && [clean.learner?.id, clean.programHolder?.id, clean.holderStudent?.id,
          clean.apprentice?.id, clean.qaProgramId, clean.holderId, clean.holderProgramId, clean.hvacEnrollmentId,
          clean.holderEnrollmentId, clean.apprenticeEnrollmentId].every(validId) && clean.holderRoster?.length === 2 &&
          ['holder-active-student','holder-completed-student'].every(kind => clean.holderRoster.some(row =>
            row.kind === kind && validId(row.id) && validId(row.enrollmentId)))
      : clean.users?.length === 5 && ['admin','employer','instructor','staff','case-manager'].every(kind =>
          clean.users.some(user => user.kind === kind && validId(user.id)));
  if (!complete) throw Error('Incomplete post-provision QA receipt');
  return clean;
}

function keyFor(secret, context) {
  if (typeof secret !== 'string' || secret.length < 32) throw Error('Missing isolated QA key');
  return hkdfSync('sha256', secret, 'elevate-qa-interrupted-shard-v1', context, 32);
}

export function sealReceipts(owner, states, secret) {
  const context = ownerContext(owner);
  const projected = {};
  for (const [name, state] of Object.entries(states)) {
    if (!receiptGroupsForOwner(owner).includes(name)) throw Error('Unexpected QA group');
    projected[name] = projectState(state, owner, name);
  }
  const bytes = Buffer.from(JSON.stringify(projected));
  if (bytes.length > maxPayload) throw Error('Oversize QA receipt');
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', keyFor(secret, context), nonce);
  cipher.setAAD(context);
  const encrypted = Buffer.concat([cipher.update(bytes), cipher.final()]);
  return Buffer.concat([nonce, cipher.getAuthTag(), encrypted]);
}

export function openReceipts(owner, sealed, secret) {
  const context = ownerContext(owner);
  if (sealed.length <= 28 || sealed.length > maxPayload + 28) throw Error('Invalid QA receipt size');
  const decipher = createDecipheriv('aes-256-gcm', keyFor(secret, context), sealed.subarray(0,12));
  decipher.setAAD(context);
  decipher.setAuthTag(sealed.subarray(12,28));
  const states = JSON.parse(Buffer.concat([decipher.update(sealed.subarray(28)),decipher.final()]).toString('utf8'));
  return Object.fromEntries(Object.entries(states).map(([name,state]) => {
    if (!receiptGroupsForOwner(owner).includes(name)) throw Error('Unexpected QA group');
    return [name,projectState(state,owner,name)];
  }));
}

export function requireQaEnvironment(env) {
  if (env.GITHUB_REPOSITORY !== repository || env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/,'') !== qaOrigin ||
      env.QA_E2E_ALLOW_PRODUCTION_DISPOSABLES === '1') throw Error('Recovery requires the isolated QA project');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const env = process.env;
  requireQaEnvironment(env);
  const owner = env.QA_PORTAL_E2E_RUN_ID;
  ownerContext(owner);
  if (!owner.startsWith(env.GITHUB_RUN_ID + '-' + env.GITHUB_RUN_ATTEMPT + '-')) throw Error('Wrong source run');
  const names = receiptGroupsForOwner(owner);
  const states = {};
  for (const name of names) states[name] = JSON.parse(await readFile(groups[name].file,'utf8'));
  await writeFile(join(env.RUNNER_TEMP,'qa-cleanup-receipt.bin'),sealReceipts(owner,states,env.SUPABASE_SERVICE_ROLE_KEY), {mode:0o600,flag:'wx'});
}
