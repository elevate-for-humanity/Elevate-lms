import assert from 'node:assert/strict';
import test from 'node:test';
import { ensureEnrollmentCatalog } from './ensure-enrollment-catalog-fixtures.mjs';

const env = { url: 'https://isdgjcdabhxxozarmxta.supabase.co', serviceRoleKey: 'fake-test-key' };
const slugs = ['cosmetology-apprenticeship', 'esthetician-apprenticeship', 'nail-technician-apprenticeship'];
const titles = ['Cosmetology', 'Esthetician Apprenticeship', 'Nail Technician Apprenticeship'];
const legacyRow = (index, overrides = {}) => ({
  slug: slugs[index], title: titles[index], name: titles[index], category: 'beauty',
  description: 'Synthetic enrollment catalog fixture for browser QA only.',
  tenant_id: 'qa', organization_id: 'qa-org', published: true, is_active: true,
  is_apprenticeship: true, is_free: false, funding_eligible: false,
  price: 100, total_cost: 100, tuition: null, ...overrides,
});
const barberRow = (overrides = {}) => ({
  slug: 'barber-apprenticeship', title: 'Barber Apprenticeship', category: 'beauty',
  tenant_id: 'qa', organization_id: 'qa-org', published: true, is_active: true,
  is_apprenticeship: true, price: 4980, total_cost: 4980, tuition: null, ...overrides,
});
function fakeClient({ anchorTenant = 'qa', anchorOverrides = {}, existing = [], beforeUpdate, beforeAnchorUpdate } = {}) {
  const rows = new Map(existing.map((row) => [row.slug, row]));
  const anchor = barberRow({ tenant_id: anchorTenant, ...anchorOverrides });
  let writes = 0, updates = 0, anchorUpdates = 0;
  return {
    rows, anchor, writes: () => writes, updates: () => updates, anchorUpdates: () => anchorUpdates,
    createClient: () => ({
      from: (table) => ({
        select: () => ({
          eq: (field, value) => ({
            maybeSingle: async () => ({ data: table === 'tenants'
              ? (field === 'slug' && value === 'elevate-lms-qa' ? { id: 'qa' } : null)
              : { ...anchor } }),
          }),
          in: async (field, values) => {
            assert.equal(field, 'slug');
            return { data: values.map((slug) => rows.get(slug)).filter(Boolean).map(row => ({ ...row })) };
          },
        }),
        upsert: async (fixtures, options) => {
          assert.equal(table, 'programs');
          assert.deepEqual(options, { onConflict: 'slug', ignoreDuplicates: true });
          writes++;
          for (const row of fixtures) if (!rows.has(row.slug)) rows.set(row.slug, { tuition: null, ...row });
          return { data: null };
        },
        update: (patch) => {
          assert.equal(table, 'programs');
          assert.ok(patch.price === 6000 || patch.price === 4980 || (patch.title === 'Cosmetology' && patch.name === 'Cosmetology'));
          if (patch.price !== undefined) assert.equal(patch.total_cost, patch.price);
          const filters = [];
          const query = {
            eq(key, value) { filters.push([key, value]); return query; },
            is(key, value) { return query.eq(key, value); },
            then(resolve) {
              if (patch.price === 4980) {
                beforeAnchorUpdate?.(anchor, filters);
                anchorUpdates++;
                if (filters.every(([key, value]) => anchor[key] === value)) Object.assign(anchor, patch);
              } else {
                beforeUpdate?.(rows, filters);
                updates++;
                for (const row of rows.values()) {
                  if (filters.every(([key, value]) => row[key] === value)) Object.assign(row, patch);
                }
              }
              resolve({ data: null });
            },
          };
          return query;
        },
      }),
    }),
  };
}
const run = fake => ensureEnrollmentCatalog({ ...env, createClient: fake.createClient });

test('reject non-QA URL before constructing the client', async () => {
  for (const url of ['https://example.supabase.co', env.url + '/unverified-path']) {
    await assert.rejects(ensureEnrollmentCatalog({ ...env, url, createClient: () => assert.fail('outside QA') }), /dedicated QA Supabase project/);
  }
});
test('reject a foreign anchor tenant before writing', async () => {
  const fake = fakeClient({ anchorTenant: 'other' });
  await assert.rejects(run(fake), /isolated QA Barber anchor/);
  assert.equal(fake.writes(), 0);
});
test('new fixtures match the public $6000 tuition on repeated runs', async () => {
  const fake = fakeClient();
  for (let attempt = 0; attempt < 2; attempt++) assert.equal(await run(fake), 3);
  assert.deepEqual([...fake.rows.keys()], slugs);
  assert.ok([...fake.rows.values()].every(row => row.tenant_id === 'qa' && row.price === 6000 && row.total_cost === 6000));
  assert.equal(fake.updates(), 0);
});
test('legacy synthetic $100 fixtures converge once without overwriting unrelated data', async () => {
  const fake = fakeClient({ existing: slugs.map((_, i) => legacyRow(i, { unrelated: 'preserve' })) });
  await run(fake); await run(fake);
  assert.equal(fake.updates(), 3);
  assert.ok([...fake.rows.values()].every(row => row.price === 6000 && row.total_cost === 6000 && row.unrelated === 'preserve'));
});
test('foreign or nonfixture rows and unexpected prices fail before legacy correction', async () => {
  for (const overrides of [{ tenant_id: 'other' }, { organization_id: 'other' }, { description: 'not synthetic' }, { price: 1200 }, { tuition: 100 }, { is_apprenticeship: false }]) {
    const protectedRow = legacyRow(1, overrides);
    const fake = fakeClient({ existing: [legacyRow(0), protectedRow, legacyRow(2)] });
    await assert.rejects(run(fake), /missing or inconsistent/);
    assert.equal(fake.updates(), 0);
    assert.equal(fake.rows.get(slugs[0]).price, 100);
    assert.deepEqual(fake.rows.get(slugs[1]), protectedRow);
  }
});
test('concurrent exact transition succeeds but ownership drift fails closed', async () => {
  const parallel = fakeClient({ existing: slugs.map((_, i) => legacyRow(i)), beforeUpdate(rows, filters) {
    const row = rows.get(filters.find(([key]) => key === 'slug')[1]);
    Object.assign(row, { price: 6000, total_cost: 6000 });
  } });
  await run(parallel);
  const drift = fakeClient({ existing: slugs.map((_, i) => legacyRow(i)), beforeUpdate(rows, filters) {
    rows.get(filters.find(([key]) => key === 'slug')[1]).organization_id = 'other';
  } });
  await assert.rejects(run(drift), /missing or inconsistent/);
  assert.ok([...drift.rows.values()].every(row => row.price === 100));
});

test('unpriced isolated Barber anchor converges to $4980 once', async () => {
  for (const amount of [null, 0]) {
    const fake = fakeClient({ anchorOverrides: { price: amount, total_cost: amount, tuition: amount } });
    await run(fake); await run(fake);
    assert.equal(fake.anchorUpdates(), 1);
    assert.equal(fake.anchor.price, 4980);
    assert.equal(fake.anchor.total_cost, 4980);
  }
});
test('preserves the existing canonical QA Barber price when legacy total_cost is zero', async () => {
  const fake = fakeClient({ anchorOverrides: { price: '4980.00', tuition: '4980.00', total_cost: '0.00' } });
  await run(fake);
  assert.equal(fake.anchorUpdates(), 0);
});
test('unexpected Barber prices and non-fixture identity fail before any write', async () => {
  for (const anchorOverrides of [{ price: 4000 }, { total_cost: 100 }, { tuition: 100 }, { title: 'Other' }, { published: false }]) {
    const fake = fakeClient({ anchorOverrides });
    await assert.rejects(run(fake), /isolated QA Barber anchor/i);
    assert.equal(fake.writes(), 0);
    assert.equal(fake.anchorUpdates(), 0);
  }
});
test('Barber anchor ownership drift fails without replacing the observed price', async () => {
  const fake = fakeClient({ anchorOverrides: { price: null, total_cost: null }, beforeAnchorUpdate(anchor) { anchor.organization_id = 'other'; } });
  await assert.rejects(run(fake), /unexpected tuition or ownership/);
  assert.equal(fake.anchor.price, null);
});



test('known synthetic cosmetology label converges without changing canonical tuition', async () => {
  const legacyTitle = { title: 'Hair Stylist Apprenticeship', name: 'Hair Stylist Apprenticeship' };
  const fake = fakeClient({ existing: [legacyRow(0, { ...legacyTitle, price: 6000, total_cost: 6000, unrelated: 'preserve' }), legacyRow(1), legacyRow(2)] });
  await run(fake); await run(fake);
  assert.equal(fake.updates(), 3);
  assert.equal(fake.rows.get(slugs[0]).title, 'Cosmetology');
  assert.equal(fake.rows.get(slugs[0]).name, 'Cosmetology');
  assert.equal(fake.rows.get(slugs[0]).price, 6000);
  assert.equal(fake.rows.get(slugs[0]).unrelated, 'preserve');
});

test('reconciles the observed numeric-string QA record with null organization ownership', async () => {
  const fake = fakeClient({ anchorOverrides: { organization_id: null }, existing: slugs.map((_, index) => legacyRow(index, {
    organization_id: null, price: '6000.00', total_cost: '6000.00',
    ...(index === 0 ? { title: 'Hair Stylist Apprenticeship', name: 'Hair Stylist Apprenticeship' } : {}),
  })) });
  await run(fake); await run(fake);
  assert.equal(fake.updates(), 1);
  assert.equal(fake.rows.get(slugs[0]).title, 'Cosmetology');
  assert.equal(fake.rows.get(slugs[0]).organization_id, null);
  assert.equal(fake.rows.get(slugs[0]).price, '6000.00');
  assert.equal(fake.rows.get(slugs[0]).total_cost, '6000.00');
});

test('legacy synthetic title and price reconcile atomically under all observed fields', async () => {
  const fake = fakeClient({ existing: [legacyRow(0, { title: 'Hair Stylist Apprenticeship', name: 'Hair Stylist Apprenticeship' }), legacyRow(1), legacyRow(2)], beforeUpdate(rows, filters) {
    if (filters.find(([key]) => key === 'slug')[1] !== slugs[0]) return;
    for (const field of ['slug', 'title', 'name', 'category', 'description', 'tenant_id', 'organization_id', 'published', 'is_active', 'is_apprenticeship', 'is_free', 'funding_eligible', 'price', 'total_cost', 'tuition']) {
      assert.ok(filters.some(([key, value]) => key === field && value === rows.get(slugs[0])[field]), 'missing CAS field ' + field);
    }
  } });
  await run(fake);
  assert.deepEqual(fake.rows.get(slugs[0]), legacyRow(0, { price: 6000, total_cost: 6000 }));
});

test('partial or unrelated labels, wrong prices and foreign ownership still fail before correction', async () => {
  const oldLabel = { title: 'Hair Stylist Apprenticeship', name: 'Hair Stylist Apprenticeship' };
  for (const overrides of [{ ...oldLabel, name: 'Cosmetology' }, { title: 'Other', name: 'Other' }, { ...oldLabel, tenant_id: 'other' }, { ...oldLabel, organization_id: 'other' }, { ...oldLabel, description: 'not synthetic' }, { ...oldLabel, price: 1200 }, { ...oldLabel, tuition: 100 }]) {
    const protectedRow = legacyRow(0, overrides);
    const fake = fakeClient({ existing: [protectedRow, legacyRow(1), legacyRow(2)] });
    await assert.rejects(run(fake), /missing or inconsistent/);
    assert.equal(fake.updates(), 0);
    assert.deepEqual(fake.rows.get(slugs[0]), protectedRow);
  }
  const fake = fakeClient({ existing: [legacyRow(0), legacyRow(1, oldLabel), legacyRow(2)] });
  await assert.rejects(run(fake), /missing or inconsistent/);
  assert.equal(fake.updates(), 0);
});

test('concurrent exact label correction succeeds while label or ownership drift fails closed', async () => {
  const oldLabel = { title: 'Hair Stylist Apprenticeship', name: 'Hair Stylist Apprenticeship' };
  const parallel = fakeClient({ existing: [legacyRow(0, { ...oldLabel, price: 6000, total_cost: 6000 }), legacyRow(1), legacyRow(2)], beforeUpdate(rows, filters) {
    if (filters.find(([key]) => key === 'slug')[1] === slugs[0]) Object.assign(rows.get(slugs[0]), { title: 'Cosmetology', name: 'Cosmetology' });
  } });
  await run(parallel);
  for (const field of ['title', 'name', 'organization_id', 'price']) {
    const fake = fakeClient({ existing: [legacyRow(0, { ...oldLabel, price: 6000, total_cost: 6000 }), legacyRow(1), legacyRow(2)], beforeUpdate(rows, filters) {
      if (filters.find(([key]) => key === 'slug')[1] === slugs[0]) rows.get(slugs[0])[field] = field === 'price' ? 1200 : 'other';
    } });
    await assert.rejects(run(fake), /missing or inconsistent/);
    assert.equal(fake.rows.get(slugs[0])[field], field === 'price' ? 1200 : 'other');
    if (field !== 'title') assert.equal(fake.rows.get(slugs[0]).title, 'Hair Stylist Apprenticeship');
  }
});
