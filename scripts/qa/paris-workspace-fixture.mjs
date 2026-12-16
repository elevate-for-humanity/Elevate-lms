import { randomBytes } from 'node:crypto';
import { appendFileSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import {
  parisDocumentFolder,
  parisExchangeKey,
  parisExchangeRowId,
} from '../../lib/paris/conversation-storage-keys.mjs';
import { verifySyntheticLearner } from './paris-production-acceptance.mjs';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const project = 'https://cuxzzpsyufcewtmicszk.supabase.co';
function requireFact(ok, error) {
  if (!ok) throw new Error(error);
}
function manifestFile() {
  return join(process.env.RUNNER_TEMP, 'paris-workspace-fixture.json');
}
export function recordParisFixture(state) {
  const path = manifestFile();
  writeFileSync(path + '.tmp', JSON.stringify(state), { mode: 0o600 });
  renameSync(path + '.tmp', path);
}
export function fixtureScope(state, runId, attempt) {
  requireFact(
    state &&
      /^[1-9]\d*$/.test(runId) &&
      /^[1-9]\d*$/.test(attempt) &&
      state.runId === runId &&
      state.attempt === attempt &&
      uuid.test(state.actor) &&
      uuid.test(state.nonce) &&
      (!state.exchangeId || uuid.test(state.exchangeId)) &&
      (!state.documentId || uuid.test(state.documentId)),
    'PARIS_QA_CLEANUP_INVALID_SCOPE',
  );
  const marker = 'PARIS acceptance ' + runId + ' ' + state.nonce;
  const session = 'paris:portal:account:' + state.actor + ':personal-workspace-v1';
  const key = parisExchangeKey(state.actor, session, state.exchangeId);
  return {
    marker,
    session,
    question: 'Give one short tip for organizing personal notes. Reference ' + marker + '.',
    ids: [parisExchangeRowId(key, 0), parisExchangeRowId(key, 1)],
    folder: parisDocumentFolder(state.actor, session) + '/' + state.documentId,
  };
}
export async function cleanupParisFixture(db, state, env, wait = delay) {
  const scope = fixtureScope(state, env.GITHUB_RUN_ID, env.GITHUB_RUN_ATTEMPT);
  const auth = await db.auth.admin.getUserById(state.actor);
  requireFact(!auth.error, 'PARIS_QA_CLEANUP_AUTH_READ_FAILED');
  verifySyntheticLearner({
    authUser: auth.data.user,
    sessionUser: { id: state.actor, email: env.E2E_LEARNER_EMAIL },
    expectedEmail: env.E2E_LEARNER_EMAIL,
    projectUrl: env.NEXT_PUBLIC_SUPABASE_URL,
  });
  // If the browser died mid-request, give the original bounded server operation time to finish.
  if (state.inFlightAt) {
    requireFact(
      Number.isSafeInteger(state.inFlightAt) && state.inFlightAt <= Date.now(),
      'PARIS_QA_CLEANUP_INVALID_START',
    );
    await wait(Math.max(0, 135_000 - (Date.now() - state.inFlightAt)));
  }
  // Both resources are independently bound to this attested run. A storage outage
  // must not prevent erasing its verified chat, or the reverse.
  const tasks = [];
  if (state.documentId) tasks.push(cleanupDocuments(db, state, scope));
  if (state.exchangeId) tasks.push(cleanupExchange(db, state, scope));
  const failures = (await Promise.allSettled(tasks))
    .filter(result => result.status === 'rejected').map(result => result.reason);
  if (failures.length === 1) throw failures[0];
  if (failures.length) throw new AggregateError(failures, 'PARIS_QA_CLEANUP_MULTIPLE_FAILURES');
}

async function cleanupDocuments(db, state, scope) {
  const bucket = db.storage.from('documents');
  const revisions = async () => {
    const { data, error } = await bucket.list(scope.folder, { limit: 3 });
    requireFact(!error && Array.isArray(data), 'PARIS_QA_CLEANUP_STORAGE_READ_FAILED');
    return data.map((file) => file.name);
  };
  const paths = [];
  for (const name of await revisions()) {
    requireFact(/^00000000[12]\.json$/.test(name), 'PARIS_QA_CLEANUP_UNEXPECTED_REVISION');
    const path = scope.folder + '/' + name;
    const { data, error } = await bucket.download(path);
    requireFact(!error && data, 'PARIS_QA_CLEANUP_DOCUMENT_READ_FAILED');
    const doc = JSON.parse(await data.text());
    requireFact(
      doc.title === scope.marker &&
        doc.id === state.documentId &&
        doc.version === Number(name.slice(0, 9)),
      'PARIS_QA_CLEANUP_DOCUMENT_MARKER_MISMATCH',
    );
    paths.push(path);
  }
  if (paths.length) {
    const { error } = await bucket.remove(paths);
    requireFact(!error && !(await revisions()).length, 'PARIS_QA_CLEANUP_DOCUMENT_REMOVE_FAILED');
  }
}

async function cleanupExchange(db, state, scope) {
  const scoped = (query) =>
    query.eq('user_id', state.actor).eq('session_id', scope.session).in('id', scope.ids);
  const read = async () => {
    const { data, error } = await scoped(
      db.from('ai_conversation_memory').select('id,role,content'),
    );
    requireFact(!error && Array.isArray(data), 'PARIS_QA_CLEANUP_EXCHANGE_READ_FAILED');
    return data;
  };
  const rows = await read();
  if (rows.length) {
    requireFact(
      rows.length === 2 &&
        rows.some(
          (r) => r.id === scope.ids[0] && r.role === 'user' && r.content === scope.question,
        ) &&
        rows.some((r) => r.id === scope.ids[1] && r.role === 'assistant'),
      'PARIS_QA_CLEANUP_EXCHANGE_MARKER_MISMATCH',
    );
    const { error } = await scoped(db.from('ai_conversation_memory').delete());
    requireFact(!error && !(await read()).length, 'PARIS_QA_CLEANUP_EXCHANGE_REMOVE_FAILED');
  }
}
// Never repurpose the persistent portal learner. A unique, non-deliverable
// address identifies this attempt even if the Auth create response is lost.
function identityEmail(env, nonce) {
  requireFact(
    /^[1-9]\d{0,17}$/.test(env.GITHUB_RUN_ID) &&
      /^[1-9]\d{0,5}$/.test(env.GITHUB_RUN_ATTEMPT) &&
      /^[a-f0-9]{24}$/.test(nonce),
    'PARIS_QA_IDENTITY_SCOPE_INVALID',
  );
  return 'paris-' + env.GITHUB_RUN_ID + '-' + env.GITHUB_RUN_ATTEMPT + '-' + nonce + '@qa.invalid';
}

async function attestIdentity(db, env, identity, wait = delay) {
  const email = identityEmail(env, identity.nonce);
  // Retry only a missing/unreadable just-created profile (PostgREST visibility
  // race); a present profile with wrong role/owner fails immediately.
  let profile, error;
  for (let attempt = 0; attempt < 5; attempt++) {
    ({ data: profile, error } = await db.from('profiles').select('id,role').eq('email', email).single());
    if (!error && profile) break;
    if (attempt < 4) await wait(500 * (attempt + 1));
  }
  // Production handle_new_user provisions 'student' (role read from user
  // metadata, 'learner' not allowlisted); 'learner' is the Auth-metadata
  // alias verifySyntheticLearner already accepts. Accept both profile
  // aliases in provision AND cleanup: requiring 'learner' here made every
  // student-provisioned disposable account fail preflight with
  // PARIS_QA_PROFILE_MISMATCH and then be undeletable by cleanup, which
  // attests through this same function. Elevated roles still mismatch.
  requireFact(!error && uuid.test(profile?.id) && ['student', 'learner'].includes(profile.role) &&
    (!identity.actor || identity.actor === profile.id), 'PARIS_QA_PROFILE_MISMATCH');
  const auth = await db.auth.admin.getUserById(profile.id);
  requireFact(!auth.error, 'PARIS_QA_CLEANUP_AUTH_READ_FAILED');
  const user = auth.data.user;
  verifySyntheticLearner({
    authUser: user, sessionUser: { id: profile.id, email }, expectedEmail: email, projectUrl: project,
  });
  requireFact(user.app_metadata.role === 'learner' &&
    user.app_metadata.qa_run_id === env.GITHUB_RUN_ID &&
    user.app_metadata.paris_attempt === env.GITHUB_RUN_ATTEMPT &&
    user.app_metadata.paris_nonce === identity.nonce, 'PARIS_QA_IDENTITY_OWNER_MISMATCH');
  return { email, actor: profile.id };
}

export async function provisionParisLearner(db, env, save) {
  const identity = { nonce: randomBytes(12).toString('hex') };
  const email = identityEmail(env, identity.nonce);
  const password = randomBytes(32).toString('base64url') + 'aB7!';
  save(identity);
  const { data, error } = await db.auth.admin.createUser({
    email, password, email_confirm: true,
    app_metadata: { qa_e2e: true, role: 'learner', qa_run_id: env.GITHUB_RUN_ID,
      paris_attempt: env.GITHUB_RUN_ATTEMPT, paris_nonce: identity.nonce },
    user_metadata: { full_name: '[QA E2E] PARIS workspace' },
  });
  requireFact(!error && uuid.test(data?.user?.id),
    'PARIS_QA_IDENTITY_CREATE_FAILED' + (Number.isInteger(error?.status) ? '_' + error.status : ''));
  const bound = { ...identity, actor: data.user.id };
  save(bound);
  try {
    return { ...await attestIdentity(db, env, bound), password };
  } catch (attestation) {
    // Just-created by this attempt under a unique nonce address: repairing its
    // own metadata/profile cannot touch a real learner. Trigger variants have
    // provisioned 'student' (role from user metadata, 'learner' not allowlisted)
    // and Auth may normalize app_metadata. Re-assert both, then full re-attest.
    // Cleanup never repairs: removeParisLearner deletes only as-is attested.
    if (!/^PARIS_QA_(PROFILE_MISMATCH|LEARNER_ATTESTATION_FAILED|IDENTITY_OWNER_MISMATCH)$/.test(attestation?.message ?? '')) throw attestation;
    const current = await db.auth.admin.getUserById(bound.actor);
    requireFact(!current.error && current.data?.user?.email?.trim().toLowerCase() === email,
      'PARIS_QA_IDENTITY_REPAIR_UNVERIFIED');
    const updated = await db.auth.admin.updateUserById(bound.actor, {
      app_metadata: { ...current.data.user.app_metadata, qa_e2e: true, role: 'learner',
        qa_run_id: env.GITHUB_RUN_ID, paris_attempt: env.GITHUB_RUN_ATTEMPT, paris_nonce: identity.nonce },
    });
    requireFact(!updated.error, 'PARIS_QA_IDENTITY_REPAIR_FAILED');
    // Verify the repair actually landed on this account's row. An
    // unverified update silently matches zero rows when the profile is
    // missing, and leaves a null/wrong email untouched when the row
    // exists by id but not by the email attestIdentity selects on; both
    // used to fall through to a second, undiagnosable PROFILE_MISMATCH.
    const profileUpdate = await db.from('profiles')
      .update({ role: 'learner', email }).eq('id', bound.actor)
      .select('id,role,email');
    requireFact(!profileUpdate.error && profileUpdate.data?.length === 1 &&
      profileUpdate.data[0].id === bound.actor &&
      profileUpdate.data[0].role === 'learner' &&
      profileUpdate.data[0].email?.trim().toLowerCase() === email,
      'PARIS_QA_PROFILE_REPAIR_FAILED');
    return { ...await attestIdentity(db, env, bound), password };
  }
}

export async function removeParisLearner(db, env, identity, state) {
  const { actor, email } = await attestIdentity(db, env, identity);
  if (state) {
    requireFact(state.actor === actor, 'PARIS_QA_MANIFEST_OWNER_MISMATCH');
    await cleanupParisFixture(db, state, { ...env, E2E_LEARNER_EMAIL: email });
    await attestIdentity(db, env, { ...identity, actor });
  }
  // Only cascade the profile created by this isolated Auth signup. Never
  // remove a learner after a failed scope, marker or storage check.
  const result = await db.auth.admin.deleteUser(actor);
  requireFact(!result.error, 'PARIS_QA_IDENTITY_DELETE_FAILED');
  const auth = await db.auth.admin.getUserById(actor);
  const profile = await db.from('profiles').select('id').eq('id', actor).maybeSingle();
  requireFact(auth.error?.status === 404 && !auth.data?.user && !profile.error && profile.data === null,
    'PARIS_QA_IDENTITY_DELETE_UNVERIFIED');
}

function optionalJson(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return undefined;
    throw error;
  }
}

async function run(env) {
  requireFact(
    env.GITHUB_REPOSITORY === 'elevate-for-humanity/Elevate-lms' &&
      env.GITHUB_REF === 'refs/heads/main' &&
      env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, '') === project &&
      env.PORTAL_E2E_SECRET_SCOPE === 'production' &&
      env.SUPABASE_SERVICE_ROLE_KEY &&
      env.GITHUB_OUTPUT &&
      env.RUNNER_TEMP,
    'PARIS_QA_CLEANUP_ENVIRONMENT_INVALID',
  );
  const { createClient } = await import('@supabase/supabase-js');
  const db = createClient(project, env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const path = join(env.RUNNER_TEMP, 'paris-identity.json');
  if (process.argv[2] === 'preflight') {
    const credentials = await provisionParisLearner(db, env, (identity) => {
      writeFileSync(path + '.tmp', JSON.stringify(identity), { mode: 0o600 });
      renameSync(path + '.tmp', path);
    });
    for (const [name, value] of Object.entries(credentials)) {
      console.info('::add-mask::' + value);
      appendFileSync(env.GITHUB_OUTPUT, name + '=' + value + '\n');
    }
    return;
  }
  requireFact(process.argv[2] === 'cleanup', 'PARIS_QA_CLEANUP_COMMAND_INVALID');
  const identity = optionalJson(path);
  const state = optionalJson(manifestFile());
  requireFact(identity && (state === undefined || (state && uuid.test(state.actor))),
    'PARIS_QA_IDENTITY_MANIFEST_INVALID');
  await removeParisLearner(db, env, identity, state);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  run(process.env).catch((error) => {
    for (const cause of error instanceof AggregateError ? error.errors : [error]) {
      console.error(/^PARIS_[A-Z_]+$/.test(cause?.message) ? cause.message : 'PARIS_QA_CLEANUP_UNVERIFIED');
    }
    process.exitCode = 1;
  });
}
