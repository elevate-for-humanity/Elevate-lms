import { pathToFileURL } from 'node:url';

const QA_ORIGIN = 'https://isdgjcdabhxxozarmxta.supabase.co';
const QA_TENANT = 'elevate-lms-qa';
const PROGRAMS = [
  ['cosmetology-apprenticeship', 'Hair Stylist Apprenticeship'],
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
    await db.from('programs').select('tenant_id,organization_id').eq('slug', 'barber-apprenticeship').maybeSingle(),
    'Unable to resolve the isolated QA catalog anchor',
  );
  if (!tenant?.id || anchor?.tenant_id !== tenant.id) {
    throw new Error('Enrollment catalog fixtures require the isolated QA Barber anchor');
  }

  const fixtures = PROGRAMS.map(([slug, title]) => ({
    slug, title, name: title, category: 'beauty',
    description: 'Synthetic enrollment catalog fixture for browser QA only.',
    tenant_id: tenant.id, organization_id: anchor.organization_id,
    is_active: true, published: true, is_apprenticeship: true,
    is_free: false, price: 100, total_cost: 100, funding_eligible: false,
  }));
  // Never update an existing row. Parallel shards can replay exactly the
  // same insert; mismatched existing rows fail the explicit readback below.
  checked(
    await db.from('programs').upsert(fixtures, { onConflict: 'slug', ignoreDuplicates: true }),
    'Unable to seed isolated QA enrollment catalog',
  );
  const rows = checked(
    await db.from('programs')
      .select('slug,title,name,tenant_id,published,is_active,is_free,price,total_cost')
      .in('slug', PROGRAMS.map(([slug]) => slug)),
    'Unable to verify isolated QA enrollment catalog',
  );
  for (const [slug, title] of PROGRAMS) {
    const program = rows?.find((row) => row.slug === slug);
    if (program?.tenant_id !== tenant.id || program.published !== true ||
      program.is_active !== true || program.is_free !== false ||
      (program.name || program.title) !== title ||
      !(Number(program.price || program.total_cost) > 0)) {
      throw new Error(`Isolated QA enrollment catalog fixture is missing or inconsistent: ${slug}`);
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
