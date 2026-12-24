import { pathToFileURL } from 'node:url';

const QA_ORIGIN = 'https://isdgjcdabhxxozarmxta.supabase.co';
const QA_TENANT = 'elevate-lms-qa';
const QA_PRICE = 6000;
const BARBER_PRICE = 4980;
const BARBER_SLUG = 'barber-apprenticeship';
const LEGACY_PRICE = 100;
const FIXTURE_DESCRIPTION = 'Synthetic enrollment catalog fixture for browser QA only.';
const PROGRAMS = [
  ['cosmetology-apprenticeship', 'Cosmetology'],
  ['esthetician-apprenticeship', 'Esthetician Apprenticeship'],
  ['nail-technician-apprenticeship', 'Nail Technician Apprenticeship'],
];

function checked(result, label) {
  if (result.error) {
    throw new Error(`${label} (${result.error.code || 'query failed'})`);
  }
  return result.data;
}

export async function ensureEnrollmentCatalog({ url, serviceRoleKey, createClient }) {
  // This step is for the isolated desktop fixture database only. There is
  // deliberately no production opt-in or fallback to the normal service URL.
  if ((url !== QA_ORIGIN && url !== QA_ORIGIN + '/') || !serviceRoleKey) {
    throw new Error('Enrollment catalog fixtures require the dedicated QA Supabase project');
  }
  const db = createClient(url, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const tenant = checked(
    await db.from('tenants').select('id').eq('slug', QA_TENANT).maybeSingle(),
    'Unable to resolve the isolated QA tenant',
  );
  const anchor = checked(
    await db.from('programs').select('slug,title,category,tenant_id,organization_id,is_active,published,is_apprenticeship,price,total_cost,tuition').eq('slug', BARBER_SLUG).maybeSingle(),
    'Unable to resolve the isolated QA catalog anchor',
  );
  if (!tenant?.id || anchor?.tenant_id !== tenant.id || anchor.slug !== BARBER_SLUG ||
      anchor.title !== 'Barber Apprenticeship' || anchor.category !== 'beauty' ||
      anchor.is_active !== true || anchor.published !== true || anchor.is_apprenticeship !== true) {
    throw new Error('Enrollment catalog fixtures require the isolated QA Barber anchor');
  }

  // programs.price is the canonical public quote. Existing QA anchors
  // can legitimately have an unset legacy total_cost.
  const absent = value => value === null || value === 0 || value === '0' || value === '0.00';
  const barberCorrect = row => row && row.tenant_id === tenant.id &&
    row.slug === BARBER_SLUG && row.title === anchor.title && row.category === anchor.category &&
    row.organization_id === anchor.organization_id && row.is_active === true &&
    row.published === true && row.is_apprenticeship === true &&
    Number(row.price) === BARBER_PRICE &&
    (absent(row.total_cost) || Number(row.total_cost) === BARBER_PRICE) &&
    (absent(row.tuition) || Number(row.tuition) === BARBER_PRICE);
  const barberUnpriced = absent(anchor.price) && absent(anchor.total_cost) && absent(anchor.tuition);
  if (!barberCorrect(anchor) && !barberUnpriced) {
    throw new Error('Isolated QA Barber anchor has unexpected tuition');
  }

  const fixtures = PROGRAMS.map(([slug, title]) => ({
    slug, title, name: title, category: 'beauty',
    description: FIXTURE_DESCRIPTION,
    tenant_id: tenant.id, organization_id: anchor.organization_id,
    is_active: true, published: true, is_apprenticeship: true,
    is_free: false, price: QA_PRICE, total_cost: QA_PRICE, funding_eligible: false,
  }));
  // Insert only missing rows. Reconcile only known legacy synthetic fixtures
  // via compare-and-set below; never overwrite unrelated catalog entries.
  checked(
    await db.from('programs').upsert(fixtures, { onConflict: 'slug', ignoreDuplicates: true }),
    'Unable to seed isolated QA enrollment catalog',
  );
  const readRows = async () => checked(
    await db.from('programs').select('slug,title,name,category,description,tenant_id,organization_id,published,is_active,is_apprenticeship,is_free,funding_eligible,price,total_cost,tuition')
      .in('slug', PROGRAMS.map(([slug]) => slug)),
    'Unable to verify isolated QA enrollment catalog',
  );
  const owns = (row, fixture) => row && Object.entries(fixture).every(([key, value]) =>
    key === 'price' || key === 'total_cost' || row[key] === value);
  const legacy = (row, fixture) => owns(row, fixture) && row.tuition === null &&
    Number(row.price) === LEGACY_PRICE && Number(row.total_cost) === LEGACY_PRICE;
  const correct = (row, fixture) => owns(row, fixture) &&
    Number(row.price) === QA_PRICE && Number(row.total_cost) === QA_PRICE &&
    (row.tuition === null || Number(row.tuition) === QA_PRICE);
  // The applicant-facing label changed to Cosmetology. Recognize only the
  // exact previous synthetic title/name pair for that same canonical slug.
  const previousTitle = (row, fixture) => fixture.slug === 'cosmetology-apprenticeship' &&
    row?.title === 'Hair Stylist Apprenticeship' && row.name === 'Hair Stylist Apprenticeship';
  const currentTitleRow = (row, fixture) => previousTitle(row, fixture)
    ? { ...row, title: fixture.title, name: fixture.name } : row;
  const rows = await readRows();
  // Validate the entire set before making even a scoped legacy correction.
  for (const fixture of fixtures) {
    const row = rows?.find((item) => item.slug === fixture.slug);
    const normalized = currentTitleRow(row, fixture);
    if (!correct(normalized, fixture) && !legacy(normalized, fixture)) {
      throw new Error(`Isolated QA enrollment catalog fixture is missing or inconsistent: ${fixture.slug}`);
    }
  }
  // Correct only the exact unpriced anchor under the dedicated QA guard.
  // A concurrent update or identity drift must not overwrite another row.
  if (barberUnpriced) {
    let update = db.from('programs').update({ price: BARBER_PRICE, total_cost: BARBER_PRICE });
    for (const [key, value] of Object.entries(anchor)) {
      update = value === null ? update.is(key, null) : update.eq(key, value);
    }
    checked(await update, 'Unable to price isolated QA Barber anchor');
  }
  const verifiedBarber = checked(
    await db.from('programs').select('slug,title,category,tenant_id,organization_id,is_active,published,is_apprenticeship,price,total_cost,tuition').eq('slug', BARBER_SLUG).maybeSingle(),
    'Unable to verify isolated QA Barber anchor',
  );
  if (!barberCorrect(verifiedBarber)) throw new Error('Isolated QA Barber anchor has unexpected tuition or ownership');

  for (const fixture of fixtures) {
    const row = rows.find((item) => item.slug === fixture.slug);
    const rename = previousTitle(row, fixture);
    const reprice = legacy(currentTitleRow(row, fixture), fixture);
    if (!rename && !reprice) continue;
    let update = db.from('programs').update({
      ...(rename ? { title: fixture.title, name: fixture.name } : {}),
      ...(reprice ? { price: fixture.price, total_cost: fixture.total_cost } : {}),
    });
    // Bind every observed identity and price field. A newer title, tuition or
    // ownership change must not be overwritten by this fixture correction.
    for (const [key, value] of Object.entries(row)) {
      update = value === null ? update.is(key, null) : update.eq(key, value);
    }
    // A concurrent shard may already have made this exact transition.
    checked(await update, 'Unable to reconcile legacy isolated QA fixture');
  }
  const verified = await readRows();
  for (const fixture of fixtures) {
    if (!correct(verified?.find((row) => row.slug === fixture.slug), fixture)) {
      throw new Error(`Isolated QA enrollment catalog fixture is missing or inconsistent: ${fixture.slug}`);
    }
  }
  return PROGRAMS.length;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { createClient } = await import('@supabase/supabase-js');
  const count = await ensureEnrollmentCatalog({
    url: process.env.NEXT_PUBLIC_SUPABASE_URL,
    serviceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY,
    createClient,
  });
  console.info(`Verified ${count} isolated QA enrollment catalog fixtures.`);
}

