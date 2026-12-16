import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanupParisFixture, fixtureScope, provisionParisLearner, removeParisLearner } from './paris-workspace-fixture.mjs';

const env = {
  GITHUB_RUN_ID: '123',
  GITHUB_RUN_ATTEMPT: '2',
  E2E_LEARNER_EMAIL: 'learner@qa.invalid',
  NEXT_PUBLIC_SUPABASE_URL: 'https://cuxzzpsyufcewtmicszk.supabase.co',
};
const state = {
  runId: '123',
  attempt: '2',
  actor: '318e325f-2b3f-43ce-8119-077fb353023f',
  nonce: '6b5451fb-9823-4332-8e9d-74fe59688d31',
  exchangeId: '105ecb52-5c2a-426e-867e-b80eba636c43',
  documentId: '69eb4270-6327-46dd-9ffb-162c4c9a0276',
};
function fixture() {
  const scope = fixtureScope(state, env.GITHUB_RUN_ID, env.GITHUB_RUN_ATTEMPT);
  const account = {
    id: state.actor,
    email: env.E2E_LEARNER_EMAIL,
    app_metadata: { qa_e2e: true, role: 'learner', qa_run_id: '321' },
  };
  const objects = new Map(
    [1, 2].map((version) => [
      scope.folder + '/00000000' + version + '.json',
      { id: state.documentId, title: scope.marker, version },
    ]),
  );
  const rows = scope.ids.map((id, i) => ({
    id,
    role: i ? 'assistant' : 'user',
    content: i ? 'example reply' : scope.question,
  }));
  const exchangeOperations = [];
  const db = {
    auth: {
      admin: {
        getUserById: async (id) => {
          assert.equal(id, state.actor);
          return { data: { user: account } };
        },
      },
    },
    storage: {
      from(bucket) {
        assert.equal(bucket, 'documents');
        return {
          list: async (folder) => {
            assert.equal(folder, scope.folder);
            return { data: [...objects.keys()].map((path) => ({ name: path.split('/').pop() })) };
          },
          download: async (path) => ({ data: new Blob([JSON.stringify(objects.get(path))]) }),
          remove: async (paths) => {
            for (const path of paths) assert.ok(objects.delete(path));
            return { error: null };
          },
        };
      },
    },
    from(table) {
      assert.equal(table, 'ai_conversation_memory');
      const query = (remove) => ({
        eq(key, actor) {
          assert.equal(key, 'user_id');
          assert.equal(actor, state.actor);
          return {
            eq(key, session) {
              assert.equal(key, 'session_id');
              assert.equal(session, scope.session);
              return {
                in: async (key, ids) => {
                  assert.equal(key, 'id');
                  assert.deepEqual(ids, scope.ids);
                  exchangeOperations.push(remove ? 'delete' : 'read');
                  if (remove) rows.length = 0;
                  return { data: rows.slice() };
                },
              };
            },
          };
        },
      });
      return { select: () => query(false), delete: () => query(true) };
    },
  };
  return { db, account, objects, rows, scope, exchangeOperations };
}
test('deletes only the attested QA exchange and two marked versions; replay is harmless', async () => {
  const { db, rows, objects } = fixture();
  await cleanupParisFixture(db, state, env);
  assert.equal(rows.length, 0);
  assert.equal(objects.size, 0);
  await cleanupParisFixture(db, state, env);
});
test('rejects unbound run, untrusted actor, extra versions, or mismatched document marker', async () => {
  for (const fault of ['run', 'actor', 'extra', 'title']) {
    const { db, account, rows, objects, scope } = fixture();
    if (fault === 'actor') account.app_metadata.qa_e2e = false;
    if (fault === 'extra') objects.set(scope.folder + '/000000003.json', {});
    if (fault === 'title') objects.values().next().value.title = 'A real draft';
    await assert.rejects(
      cleanupParisFixture(db, { ...state, attempt: fault === 'run' ? '3' : state.attempt }, env),
      /PARIS_QA_/,
    );
    // Invalid shared scope blocks both resources. A bad document marker blocks only its own deletion.
    assert.equal(rows.length, fault === 'run' || fault === 'actor' ? 2 : 0);
    assert.equal(objects.size, fault === 'extra' ? 3 : 2);
  }
});
test('refuses an exchange whose question does not contain this exact fixture marker', async () => {
  const { db, rows } = fixture();
  rows[0].content = 'An unrelated conversation';
  await assert.rejects(
    cleanupParisFixture(db, { ...state, documentId: undefined }, env),
    /EXCHANGE_MARKER_MISMATCH/,
  );
  assert.equal(rows.length, 2);
});

for (const failedOperation of ['list', 'remove']) {
  test('still removes and verifies the marked chat when document ' + failedOperation + ' fails', async () => {
    const { db, rows, objects, exchangeOperations } = fixture();
    const bucket = db.storage.from('documents');
    bucket[failedOperation] = async () => ({ error: new Error('test storage outage') });
    db.storage.from = () => bucket;
    await assert.rejects(cleanupParisFixture(db, state, env), /PARIS_QA_CLEANUP_(STORAGE_READ|DOCUMENT_REMOVE)_FAILED/);
    assert.equal(objects.size, 2);
    assert.equal(rows.length, 0);
    assert.deepEqual(exchangeOperations, ['read', 'delete', 'read']);
  });
}

test('cleans marked revisions independently and preserves a mismatched exchange', async () => {
  const { db, rows, objects, exchangeOperations } = fixture();
  rows[0].content = 'Different question';
  await assert.rejects(cleanupParisFixture(db, state, env), /EXCHANGE_MARKER_MISMATCH/);
  assert.equal(rows.length, 2);
  assert.equal(objects.size, 0);
  assert.deepEqual(exchangeOperations, ['read']);
});

function learnerFixture() {
  const { db, account, rows, objects } = fixture();
  const query = db.from.bind(db);
  const saved = [];
  let deleted = false;
  db.auth.admin.createUser = async ({ email, email_confirm, app_metadata }) => {
    assert.match(email, /^paris-123-2-[a-f0-9]{24}@qa\.invalid$/);
    assert.equal(email_confirm, true);
    Object.assign(account, { email, app_metadata });
    return { data: { user: account } };
  };
  db.auth.admin.deleteUser = async id => {
    assert.equal(id, state.actor);
    deleted = true;
    db.auth.admin.getUserById = async () => ({ error: { status: 404 } });
    return { error: null };
  };
  db.from = table => table !== 'profiles' ? query(table) : {
    select: () => ({
      eq: (key, value) => ({
        single: async () => {
          assert.deepEqual([key, value], ['email', account.email]);
          return { data: { id: account.id, role: 'learner' } };
        },
        maybeSingle: async () => {
          assert.deepEqual([key, value], ['id', account.id]);
          return { data: deleted ? null : { id: account.id } };
        },
      }),
    }),
  };
  return { db, account, saved, rows, objects, deleted: () => deleted,
    create: () => provisionParisLearner(db, env, value => saved.push(value)) };
}

test('one new attempt owns its Auth account, chat and document, with no saved password', async () => {
  const f = learnerFixture();
  const credentials = await f.create();
  assert.equal(credentials.actor, state.actor);
  assert.equal(credentials.email, f.account.email);
  assert.ok(credentials.password.length > 40);
  assert.deepEqual(f.saved.map(Object.keys), [['nonce'], ['nonce', 'actor']]);
  assert.notEqual(credentials.email, (await learnerFixture().create()).email);
  await removeParisLearner(f.db, env, f.saved.at(-1), state);
  assert.equal(f.rows.length + f.objects.size, 0);
  assert.equal(f.deleted(), true);
});

test('pre-browser failure cleans only an attested account, including a lost create response', async () => {
  const f = learnerFixture();
  const create = f.db.auth.admin.createUser;
  f.db.auth.admin.createUser = async request => {
    await create(request);
    throw new Error('lost response');
  };
  await assert.rejects(f.create(), /lost response/);
  await removeParisLearner(f.db, env, f.saved[0], undefined);
  assert.equal(f.deleted(), true);
});

test('no account deletion for mismatched ownership or failed content checks', async () => {
  for (const fault of ['nonce', 'run', 'attempt', 'marker', 'actor', 'role', 'qa']) {
    const f = learnerFixture();
    await f.create();
    const metadata = f.account.app_metadata;
    const recorded = { ...state };
    if (fault === 'nonce') metadata.paris_nonce = 'x';
    if (fault === 'run') metadata.qa_run_id = '99';
    if (fault === 'attempt') metadata.paris_attempt = '1';
    if (fault === 'role') metadata.role = 'admin';
    if (fault === 'qa') metadata.qa_e2e = false;
    if (fault === 'marker') f.rows[0].content = 'unowned';
    if (fault === 'actor') recorded.actor = state.exchangeId;
    await assert.rejects(removeParisLearner(f.db, env, f.saved.at(-1), recorded), /PARIS_QA_/);
    assert.equal(f.deleted(), false);
    assert.equal(f.rows.length, 2);
  }
});

test('a missing Auth deletion receipt cannot certify cleanup', async () => {
  const f = learnerFixture();
  await f.create();
  f.db.auth.admin.deleteUser = async () => ({ error: null });
  await assert.rejects(removeParisLearner(f.db, env, f.saved.at(-1)), /DELETE_UNVERIFIED/);
});

test('repairs only its just-created learner when the profile trigger provisions student', async () => {
  const f = learnerFixture();
  const create = f.db.auth.admin.createUser;
  let profileRole = 'student';
  f.db.auth.admin.createUser = async request => {
    const result = await create(request);
    f.account.app_metadata = { provider: 'email' };
    return result;
  };
  f.db.auth.admin.updateUserById = async (id, { app_metadata }) => {
    assert.equal(id, state.actor);
    f.account.app_metadata = app_metadata;
    return { data: { user: f.account }, error: null };
  };
  const from = f.db.from.bind(f.db);
  f.db.from = table => table !== 'profiles' ? from(table) : {
    select: () => ({ eq: () => ({
      single: async () => ({ data: { id: f.account.id, role: profileRole }, error: null }),
      maybeSingle: async () => ({ data: { id: f.account.id }, error: null }),
    }) }),
    update: ({ role, email }) => ({ eq: (key, value) => ({
      select: async () => {
        assert.deepEqual([key, value], ['id', state.actor]);
        profileRole = role;
        return { data: [{ id: state.actor, role, email }], error: null };
      },
    }) }),
  };
  const credentials = await f.create();
  assert.equal(credentials.actor, state.actor);
  assert.equal(profileRole, 'learner');
  assert.equal(f.account.app_metadata.qa_e2e, true);
  assert.equal(f.account.app_metadata.paris_nonce, f.saved[0].nonce);
});

test('cleanup accepts the student profile alias but refuses an elevated profile', async () => {
  const f = learnerFixture();
  await f.create();
  let profileRole = 'admin';
  const from = f.db.from.bind(f.db);
  f.db.from = table => table !== 'profiles' ? from(table) : {
    select: () => ({ eq: () => ({
      single: async () => ({ data: { id: f.account.id, role: profileRole }, error: null }),
      maybeSingle: async () => ({ data: f.deleted() ? null : { id: f.account.id }, error: null }),
    }) }),
  };
  await assert.rejects(removeParisLearner(f.db, env, f.saved.at(-1)), /PARIS_QA_PROFILE_MISMATCH/);
  assert.equal(f.deleted(), false);
  profileRole = 'student';
  await removeParisLearner(f.db, env, f.saved.at(-1));
  assert.equal(f.deleted(), true);
});

test('a zero-row profile repair fails by name instead of a second profile mismatch', async () => {
  const f = learnerFixture();
  const from = f.db.from.bind(f.db);
  f.db.from = table => table !== 'profiles' ? from(table) : {
    select: () => ({ eq: () => ({
      single: async () => ({ data: { id: f.account.id, role: 'guest' }, error: null }),
      maybeSingle: async () => ({ data: null, error: null }),
    }) }),
    update: () => ({ eq: () => ({ select: async () => ({ data: [], error: null }) }) }),
  };
  f.db.auth.admin.updateUserById = async (id, { app_metadata }) => {
    f.account.app_metadata = app_metadata;
    return { data: { user: f.account }, error: null };
  };
  await assert.rejects(f.create(), /PARIS_QA_PROFILE_REPAIR_FAILED/);
});
