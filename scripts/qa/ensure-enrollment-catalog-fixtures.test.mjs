import assert from 'node:assert/strict';
import test from 'node:test';
import { ensureEnrollmentCatalog } from './ensure-enrollment-catalog-fixtures.mjs';

const env = { url: 'https://isdgjcdabhxxozarmxta.supabase.co', serviceRoleKey: 'fake-test-key' };
function fakeClient({ anchorTenant = 'qa', existing = [] } = {}) {
  const rows = new Map(existing.map((row) => [row.slug, row]));
  let writes = 0;
  return {
    rows, writes: () => writes,
    createClient: () => ({
      from: (table) => ({
        select: () => ({
          eq: (field, value) => ({
            maybeSingle: async () => ({ data: table === 'tenants'
              ? (field === 'slug' && value === 'elevate-lms-qa' ? { id: 'qa' } : null)
              : { tenant_id: anchorTenant, organization_id: 'qa-org' } }),
          }),
          in: async (field, slugs) => {
            assert.equal(field, 'slug');
            return { data: slugs.map((slug) => rows.get(slug)).filter(Boolean) };
          },
        }),
        upsert: async (fixtures, options) => {
          assert.equal(table, 'programs');
          assert.deepEqual(options, { onConflict: 'slug', ignoreDuplicates: true });
          writes++;
          for (const row of fixtures) if (!rows.has(row.slug)) rows.set(row.slug, row);
          return { data: null };
        },
      }),
    }),
  };
}

test('reject non-QA URL before constructing the client', async () => {
  for (const url of ['https://example.supabase.co', env.url + '/unverified-path']) {
    await assert.rejects(ensureEnrollmentCatalog({
      ...env, url, createClient: () => assert.fail('outside QA'),
    }), /dedicated QA Supabase project/);
  }
});

test('reject a foreign anchor tenant before writing', async () => {
  const fake = fakeClient({ anchorTenant: 'other' });
  await assert.rejects(ensureEnrollmentCatalog({ ...env, createClient: fake.createClient }),
    /isolated QA Barber anchor/);
  assert.equal(fake.writes(), 0);
});

test('insert the three positive-price QA rows once and read them back on replay', async () => {
  const fake = fakeClient();
  for (let attempt = 0; attempt < 2; attempt++) {
    assert.equal(await ensureEnrollmentCatalog({ ...env, createClient: fake.createClient }), 3);
  }
  assert.deepEqual([...fake.rows.keys()], [
    'cosmetology-apprenticeship', 'esthetician-apprenticeship', 'nail-technician-apprenticeship',
  ]);
  assert.equal(fake.rows.get('cosmetology-apprenticeship').title, 'Hair Stylist Apprenticeship');
  assert.ok([...fake.rows.values()].every((row) => row.tenant_id === 'qa' && row.price > 0));
});

test('do not silently overwrite a conflicting row', async () => {
  const protectedRow = { slug: 'esthetician-apprenticeship', tenant_id: 'other' };
  const fake = fakeClient({ existing: [protectedRow] });
  await assert.rejects(ensureEnrollmentCatalog({ ...env, createClient: fake.createClient }),
    /missing or inconsistent: esthetician-apprenticeship/);
  assert.equal(fake.rows.get(protectedRow.slug), protectedRow);
});
