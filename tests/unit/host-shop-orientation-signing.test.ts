// @vitest-environment node
import { test, expect } from 'vitest';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { PGlite } from '@electric-sql/pglite';
import * as mod from '@/lib/partners/host-shop-orientation-signing';
const db = ({
  member = { role: 'owner' },
  profile = { role: 'partner', is_active: true },
  error = null,
} = {}) => ({
  from(table) {
    const chain = {
      select: () => chain,
      eq: () => chain,
      in: () => chain,
      maybeSingle: async () => ({ data: table === 'profiles' ? profile : member, error }),
    };
    return chain;
  },
});
test('unrelated reports cannot block signing, while unavailable compliance reads cannot certify readiness', () => {
  assert.equal(mod.hostShopOrientationDataUnavailable(['work hours', 'practical services']), false);
  for (const name of [
    'uploaded documents',
    'document requirements',
    'assigned programs',
    'content-protection agreement',
  ])
    assert.equal(mod.hostShopOrientationDataUnavailable([name]), true);
});
test('authorized owner can sign; preview administrators, suspended and unrelated users cannot', async () => {
  assert.equal(await mod.hostShopOrientationSignerAllowed(db(), 'p', 'u'), true);
  for (const role of ['admin', 'super_admin', 'org_admin'])
    assert.equal(
      await mod.hostShopOrientationSignerAllowed(db({ profile: { role } }), 'p', 'u'),
      false,
    );
  assert.equal(await mod.hostShopOrientationSignerAllowed(db({ member: null }), 'p', 'u'), false);
  assert.equal(
    await mod.hostShopOrientationSignerAllowed(
      db({ profile: { role: 'partner', suspended: true } }),
      'p',
      'u',
    ),
    false,
  );
  assert.equal(
    await mod.hostShopOrientationSignerAllowed(
      db({ profile: { role: 'partner', is_active: false } }),
      'p',
      'u',
    ),
    false,
  );
});
test('authority lookup errors are never treated as permission', async () => {
  await assert.rejects(
    mod.hostShopOrientationSignerAllowed(db({ error: { message: 'unavailable' } }), 'p', 'u'),
    /AUTHORITY_UNAVAILABLE/,
  );
});
test('one exact RPC must return both durable receipt identifiers', async () => {
  let calls = 0;
  const input = {
    partnerId: 'p',
    userId: 'u',
    signatureData: 'signed',
    ip: '127.0.0.1',
    userAgent: 'test',
  };
  const receipt = { signature_id: 's', acknowledgment_id: 'a', completed: true };
  assert.deepEqual(
    await mod.saveHostShopOrientation(
      {
        rpc: async (name, args) => {
          calls++;
          assert.equal(name, 'complete_host_shop_orientation');
          assert.deepEqual(args, {
            p_partner_id: 'p',
            p_user_id: 'u',
            p_signature_data: 'signed',
            p_ip_address: '127.0.0.1',
            p_user_agent: 'test',
          });
          return { data: receipt, error: null };
        },
      },
      input,
    ),
    receipt,
  );
  assert.equal(calls, 1);
  for (const data of [
    null,
    {},
    { signature_id: 's', completed: true },
    { ...receipt, completed: false },
  ])
    await assert.rejects(
      mod.saveHostShopOrientation({ rpc: async () => ({ data, error: null }) }, input),
      /RECEIPT_MISSING/,
    );
  await assert.rejects(
    mod.saveHostShopOrientation({ rpc: async () => ({ error: { message: 'rollback' } }) }, input),
    /SAVE_FAILED:rollback/,
  );
  await assert.rejects(
    mod.saveHostShopOrientation(
      { rpc: async () => ({ error: { message: 'HOST_SHOP_ORIENTATION_DOCUMENT_CHANGED' } }) },
      input,
    ),
    (error) =>
      error instanceof mod.HostShopOrientationRuleError &&
      error.code === 'HOST_SHOP_ORIENTATION_DOCUMENT_CHANGED',
  );
});
test('orientation action retains registered-standard guard and delegates all writes to the transaction', () => {
  const page = fs.readFileSync(
    new URL('../../apps/lms/app/host-shop/orientation/page.tsx', import.meta.url),
    'utf8',
  );
  const action = page.slice(
    page.indexOf('async function completeOrientation('),
    page.indexOf('export default async function'),
  );
  assert.match(action, /hostShopOrientationSignerAllowed/);
  assert.match(action, /missingHostShopRegisteredStandards/);
  assert.match(action, /saveHostShopOrientation/);
  assert.doesNotMatch(action, /\.insert\(|\.update\(/);
  assert.match(action, /evidenceDocuments/);
  assert.match(action, /contentAgreementVersion: HOST_SHOP_CONTENT_AGREEMENT_VERSION/);
  assert.match(action, /HostShopOrientationRuleError/);
});
test('PostgreSQL transaction rejects unauthorized/stale evidence, rolls back injected failure, and reuses a retry receipt', async () => {
  const database = new PGlite();
  try {
    await database.exec('create role anon; create role authenticated; create role service_role;');
    const sql = execFileSync(
      process.execPath,
      ['scripts/supabase/host-shop-orientation-rehearsal.mjs'],
      { encoding: 'utf8' },
    );
    const result = await database.exec(sql);
    expect(result.at(-1)?.rows).toEqual([{ fixture_cleaned: true }]);
  } finally {
    await database.close();
  }
});
