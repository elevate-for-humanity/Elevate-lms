import { readFileSync, renameSync, writeFileSync } from 'node:fs';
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
async function run(env) {
  requireFact(
    env.GITHUB_REPOSITORY === 'elevate-for-humanity/Elevate-lms' &&
      env.GITHUB_REF === 'refs/heads/main' &&
      env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, '') === project &&
      env.PORTAL_E2E_SECRET_SCOPE === 'production' &&
      env.SUPABASE_SERVICE_ROLE_KEY &&
      env.E2E_LEARNER_EMAIL &&
      env.RUNNER_TEMP,
    'PARIS_QA_CLEANUP_ENVIRONMENT_INVALID',
  );
  const { createClient } = await import('@supabase/supabase-js');
  const db = createClient(project, env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  if (process.argv[2] === 'preflight') {
    const { data, error } = await db
      .from('profiles')
      .select('id')
      .eq('email', env.E2E_LEARNER_EMAIL)
      .single();
    requireFact(!error && data?.id, 'PARIS_QA_CLEANUP_IDENTITY_UNAVAILABLE');
    const auth = await db.auth.admin.getUserById(data.id);
    requireFact(!auth.error, 'PARIS_QA_CLEANUP_AUTH_READ_FAILED');
    verifySyntheticLearner({
      authUser: auth.data.user,
      sessionUser: { id: data.id, email: env.E2E_LEARNER_EMAIL },
      expectedEmail: env.E2E_LEARNER_EMAIL,
      projectUrl: project,
    });
    return;
  }
  requireFact(process.argv[2] === 'cleanup', 'PARIS_QA_CLEANUP_COMMAND_INVALID');
  let state;
  try {
    state = JSON.parse(readFileSync(manifestFile(), 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return;
    throw error;
  }
  await cleanupParisFixture(db, state, env);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  run(process.env).catch((error) => {
    for (const cause of error instanceof AggregateError ? error.errors : [error]) {
      console.error(/^PARIS_[A-Z_]+$/.test(cause?.message) ? cause.message : 'PARIS_QA_CLEANUP_UNVERIFIED');
    }
    process.exitCode = 1;
  });
}
