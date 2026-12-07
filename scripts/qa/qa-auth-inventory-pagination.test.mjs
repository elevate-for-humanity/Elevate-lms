import test from 'node:test';
import assert from 'node:assert/strict';
import { createClient } from '@supabase/supabase-js';
import {
  QA_AUTH_INVENTORY_MAX_PAGES,
  QA_AUTH_INVENTORY_PER_PAGE,
  qaAuthInventoryFetch,
  scanQaAuthInventory,
} from './qa-auth-inventory-pagination.mjs';

// A virtual inventory: pages are generated on demand, so tests can model
// inventories far larger than any real project without materializing them.
function virtualDb(total, { failAt = null, endless = false } = {}) {
  const calls = [];
  return {
    calls,
    auth: {
      admin: {
        async listUsers({ page, perPage }) {
          calls.push(page);
          if (failAt === page) return { error: { message: 'unavailable' } };
          if (endless) {
            const users = Array.from({ length: perPage }, (_, i) => ({
              id: `endless-${page}-${i}`,
              email: `endless-${page}-${i}@qa.invalid`,
            }));
            return { data: { users, nextPage: page + 1 } };
          }
          const start = (page - 1) * perPage;
          const count = Math.max(0, Math.min(perPage, total - start));
          const users = Array.from({ length: count }, (_, i) => ({
            id: `user-${start + i}`,
            email: `user-${start + i}@qa.invalid`,
          }));
          return {
            data: {
              users,
              nextPage: start + count < total ? page + 1 : null,
              total,
            },
          };
        },
      },
    },
  };
}

test('the default scan bound covers at least one million users', () => {
  assert.ok(QA_AUTH_INVENTORY_PER_PAGE >= 100);
  assert.ok(QA_AUTH_INVENTORY_MAX_PAGES * QA_AUTH_INVENTORY_PER_PAGE >= 1_000_000);
});

test('scan enumerates every page until the inventory is exhausted', async () => {
  // 25,250 users at the default page size is 253 pages — beyond the
  // former 250-page receipt cap that broke cleanup once the accumulated
  // fixture population grew past it.
  const db = virtualDb(25_250);
  const seen = [];
  await scanQaAuthInventory(db, (users) => seen.push(...users));
  assert.equal(seen.length, 25_250);
  assert.equal(seen[0].id, 'user-0');
  assert.equal(seen.at(-1).id, 'user-25249');
  assert.equal(db.calls.length, 253);
  assert.equal(db.calls.at(-1), 253);
});

test('scan completes when the final page is exactly full', async () => {
  const db = virtualDb(200);
  const seen = [];
  await scanQaAuthInventory(db, (users) => seen.push(...users), { perPage: 100 });
  assert.equal(seen.length, 200);
});

test('scan honors a caller page size across many pages', async () => {
  const db = virtualDb(1_005);
  let pages = 0;
  await scanQaAuthInventory(db, () => { pages += 1; }, { perPage: 10 });
  assert.equal(pages, 101);
});

test('scan fails closed when the safety bound is exceeded', async () => {
  const db = virtualDb(0, { endless: true });
  await assert.rejects(
    () => scanQaAuthInventory(db, () => {}, { perPage: 100, maxPages: 3 }),
    /exceeded bounded verification limit/,
  );
  assert.deepEqual(db.calls, [1, 2, 3]);
});

test('scan surfaces a list error instead of guessing at the inventory', async () => {
  const db = virtualDb(500, { failAt: 2 });
  await assert.rejects(() => scanQaAuthInventory(db, () => {}), /could not verify Auth inventory/);
  const malformed = {
    auth: { admin: { async listUsers() { return { data: { users: null } }; } } },
  };
  await assert.rejects(() => scanQaAuthInventory(malformed, () => {}), /could not verify Auth inventory/);
});

test('scan rejects a repeated page instead of looping over a shifting inventory', async () => {
  const pageUsers = Array.from({ length: 100 }, (_, i) => ({ id: `other-${i}` }));
  const db = {
    auth: {
      admin: {
        async listUsers({ page }) {
          return { data: { users: pageUsers, nextPage: page + 1 } };
        },
      },
    },
  };
  await assert.rejects(() => scanQaAuthInventory(db, () => {}), /repeated Auth inventory page/);
});

// Regression for the PR #3149 shard-4 cleanup failure: every test passed,
// then the post-test cleanup threw 'QA cleanup incomplete Auth inventory'
// even though the fixtures were all present. GoTrue computes the total
// and the page rows in separate statements over a live table, so while
// parallel jobs create and remove Auth users the terminal page can
// report a total a few users larger than the tail it delivered. That is
// drift in the count, not a truncated scan: a fresh pass over the
// settled inventory must certify completeness.
test('scan restarts when the terminal total reflects mid-scan drift, then completes', async () => {
  let passes = 0;
  const calls = [];
  const db = {
    auth: {
      admin: {
        async listUsers({ page, perPage }) {
          calls.push(page);
          if (page === 1) passes += 1;
          const total = 250;
          const start = (page - 1) * perPage;
          const count = Math.max(0, Math.min(perPage, total - start));
          const users = Array.from({ length: count }, (_, i) => ({
            id: `user-${start + i}`,
            email: `user-${start + i}@qa.invalid`,
          }));
          return {
            data: {
              users,
              nextPage: start + count < total ? page + 1 : null,
              // First pass only: the count was taken before three users
              // were removed, so it overstates the delivered tail by 3.
              total: passes === 1 && page === 3 ? total + 3 : total,
            },
          };
        },
      },
    },
  };
  const seen = new Set();
  await scanQaAuthInventory(db, (users) => users.forEach((user) => seen.add(user.id)), { perPage: 100 });
  assert.equal(seen.size, 250);
  assert.deepEqual(calls, [1, 2, 3, 1, 2, 3]);
});

test('scan still fails closed when every pass reports an incomplete inventory', async () => {
  let calls = 0;
  const db = {
    auth: {
      admin: {
        async listUsers() {
          calls += 1;
          return { data: { users: [], nextPage: null, total: 1200 } };
        },
      },
    },
  };
  await assert.rejects(() => scanQaAuthInventory(db, () => {}), /incomplete Auth inventory/);
  assert.equal(calls, 3);
});

test('scan does not restart when the reported total is stale-low', async () => {
  const calls = [];
  const db = {
    auth: {
      admin: {
        async listUsers({ page, perPage }) {
          calls.push(page);
          const total = 250;
          const start = (page - 1) * perPage;
          const count = Math.max(0, Math.min(perPage, total - start));
          const users = Array.from({ length: count }, (_, i) => ({
            id: `user-${start + i}`,
            email: `user-${start + i}@qa.invalid`,
          }));
          // The count understates the inventory: the scan received more
          // users than the total claims, so nothing can have been missed
          // and no restart is warranted.
          return { data: { users, nextPage: start + count < total ? page + 1 : null, total: total - 10 } };
        },
      },
    },
  };
  const seen = [];
  await scanQaAuthInventory(db, (users) => seen.push(...users), { perPage: 100 });
  assert.equal(seen.length, 250);
  assert.deepEqual(calls, [1, 2, 3]);
});

test('transient Auth list error retries same page without duplicate delivery', async () => {
  const db = virtualDb(250);
  const list = db.auth.admin.listUsers;
  let interrupted = false;
  db.auth.admin.listUsers = async args => {
    if (args.page === 2 && !interrupted) {
      interrupted = true;
      db.calls.push(args.page);
      return { error: { status: 503, message: 'private provider response' } };
    }
    return list(args);
  };
  const seen = [];
  await scanQaAuthInventory(db, users => seen.push(...users));
  assert.equal(seen.length, 250);
  assert.equal(new Set(seen.map(u => u.id)).size, 250);
  assert.deepEqual(db.calls, [1, 2, 2, 3]);
});

test('persistent retryable Auth error fails closed with sanitized diagnostics', async () => {
  let calls = 0, delivered = 0;
  const db = { auth: { admin: { async listUsers() {
    calls++;
    throw Object.assign(new Error('private provider response'), { name: 'AuthRetryableFetchError', status: 0 });
  } } } };
  await assert.rejects(() => scanQaAuthInventory(db, () => delivered++), error => {
    assert.match(error.message, /could not verify Auth inventory \(page=1, status=0, attempts=3\)/);
    assert.doesNotMatch(error.message, /private provider response/);
    return true;
  });
  assert.equal(calls, 3);
  assert.equal(delivered, 0);
});

test('permanent Auth errors and malformed successful responses are not retried', async () => {
  for (const response of [{ error: { status: 403, message: 'private provider response' } }, { data: { users: null } }]) {
    let calls = 0;
    const db = { auth: { admin: { async listUsers() { calls++; return response; } } } };
    await assert.rejects(() => scanQaAuthInventory(db, () => assert.fail('must not deliver users')), /could not verify Auth inventory/);
    assert.equal(calls, 1);
  }
});

test('the pinned Auth SDK retries non-JSON 408 and 429, and preserves a permanent non-JSON 403', async () => {
  const origin = 'https://qa-inventory.invalid';
  for (const status of [408, 429, 403]) {
    const pages = [], delivered = [];
    const wireFetch = async (input) => {
      pages.push(new URL(input).searchParams.get('page'));
      if (pages.length === 1) return new Response(status === 408 ? null : '<html>private gateway data</html>', {status});
      return Response.json({users:[{id:'one'}]});
    };
    const db = createClient(origin, 'qa-fixture', {
      auth: {autoRefreshToken:false,persistSession:false},
      global: {fetch:qaAuthInventoryFetch(origin, wireFetch)},
    });
    const scan = scanQaAuthInventory(db, users=>delivered.push(...users));
    if (status===403) {
      await assert.rejects(scan, {message:'QA cleanup could not verify Auth inventory (page=1, status=403, attempts=1)'});
      assert.deepEqual(pages,['1']);
      assert.deepEqual(delivered,[]);
    } else {
      await scan;
      assert.deepEqual(pages,['1','1']);
      assert.deepEqual(delivered,[{id:'one'}]);
    }
  }
});

test('other Auth methods, other paths and other origins keep their original gateway response', async () => {
  const origin = 'https://qa-inventory.invalid';
  for (const [method,url] of [
    ['POST',origin+'/auth/v1/admin/users'],
    ['GET',origin+'/auth/v1/admin/users/user-id'],
    ['GET','https://other.invalid/auth/v1/admin/users'],
  ]) {
    const source = new Response('original response', {status:403});
    const wrapped = qaAuthInventoryFetch(origin, async()=>source);
    assert.equal(await wrapped(new Request(url,{method})),source);
  }
});
