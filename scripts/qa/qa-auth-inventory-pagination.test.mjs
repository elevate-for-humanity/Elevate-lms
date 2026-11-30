import test from 'node:test';
import assert from 'node:assert/strict';
import {
  QA_AUTH_INVENTORY_MAX_PAGES,
  QA_AUTH_INVENTORY_PER_PAGE,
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
