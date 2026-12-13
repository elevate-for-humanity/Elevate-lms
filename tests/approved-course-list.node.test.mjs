import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Approved course list enforcement pin (Dec 13, 2026).
//
// Elizabeth's rule: nothing may be offered that is neither on the approved
// course list nor a documented equivalent, and no mapping may be guessed.
// The authoritative records this pin enforces against:
//   - U.S. DOL RAPIDS registration 2025-IN-132301, observed inventory
//     (lib/apprenticeship/rapids-verified-inventory.ts) and the signed
//     Appendix A standards (lib/compliance/appendix-a-standards.ts) for
//     apprenticeship occupations;
//   - the approved content-provider registry
//     (lib/curriculum/approved-providers.ts) plus documented credential
//     bodies for program-attached external courses
//     (data/external-courses/fast-launch.json).
// The full mapping table lives in the goal workspace:
// approved-course-list-mapping-2026-12-13.md.
//
// This pin fails if: an apprenticeship-type catalog program is not a
// registered occupation; a registered occupation silently loses its
// catalog program (documented exceptions must stay documented); an
// external course names a partner outside the approved/documented set or
// attaches to a program slug that exists nowhere; or the CareerSafe
// reconciliation (no Elevate fee without an authorization record) is
// reverted.

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const read = (rel) => readFileSync(join(repoRoot, rel), 'utf8');

// ── RAPIDS registered occupations ───────────────────────────────────────────
const inventory = read('lib/apprenticeship/rapids-verified-inventory.ts');
const rapidsSlugs = new Set(
  [...inventory.matchAll(/"slug":\s*"([^"]+)"/g)].map((m) => m[1]),
);
assert.ok(rapidsSlugs.size >= 6, 'RAPIDS inventory should list six occupations');

const appendixA = read('lib/compliance/appendix-a-standards.ts');
const appendixASlugs = new Set(
  [...appendixA.matchAll(/programSlugs:\s*\[([^\]]+)\]/g)].flatMap((m) =>
    [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]),
  ),
);

// ── Static program catalog ──────────────────────────────────────────────────
const indexTs = read('data/programs/index.ts');
const importByConst = new Map(
  [...indexTs.matchAll(/import\s*\{\s*(\w+)\s*\}\s*from\s*'\.\/([\w-]+)'/g)].map(
    (m) => [m[1], m[2]],
  ),
);
const staticArrayBody = indexTs.match(
  /STATIC_PROGRAMS: ProgramSchema\[\] = \[([\s\S]*?)\];/,
)[1];
const staticConsts = [...staticArrayBody.matchAll(/^\s*(\w+),?\s*$/gm)].map(
  (m) => m[1],
);
assert.ok(staticConsts.length >= 30, 'static catalog should list 30+ programs');

function programSlug(fileBase, source) {
  const literal = source.match(/slug:\s*'([^']+)'/);
  if (literal) return literal[1];
  if (source.includes('REGISTERED.programSlug')) return 'barber-apprenticeship';
  if (source.includes('plan.slug')) {
    const plan = read('lib/programs/forklift-manufacturing.ts');
    return plan.match(/slug:\s*'([^']+)'/)[1];
  }
  throw new Error(`cannot resolve slug for data/programs/${fileBase}.ts`);
}

const staticPrograms = staticConsts.map((constName) => {
  const fileBase = importByConst.get(constName);
  assert.ok(fileBase, `STATIC_PROGRAMS entry ${constName} has no import`);
  const source = read(`data/programs/${fileBase}.ts`);
  const type = source.match(/programType:\s*'([^']+)'/)?.[1] ?? '';
  return { slug: programSlug(fileBase, source), type, fileBase };
});
const staticSlugs = new Set(staticPrograms.map((p) => p.slug));

// Registered occupations with no catalog program yet. Each entry must keep
// its documented basis in the mapping table; adding a silent exception here
// is exactly what this pin exists to prevent.
const REGISTERED_WITHOUT_PROGRAM = new Map([
  [
    'building-services-technician',
    'RAPIDS 0688CB registered; curriculum blueprint exists at lib/curriculum/blueprints/building-services.ts; no program record yet (flagged in the Dec 13, 2026 mapping)',
  ],
]);

test('every apprenticeship-type catalog program is a registered occupation', () => {
  const registered = new Set([...rapidsSlugs, ...appendixASlugs]);
  const offenders = staticPrograms.filter(
    (p) => p.type === 'apprenticeship' && !registered.has(p.slug),
  );
  assert.deepEqual(
    offenders.map((p) => `${p.slug} (${p.fileBase})`),
    [],
    'apprenticeship programs must map to a RAPIDS/Appendix A occupation',
  );
});

test('every registered occupation has a catalog program or a documented exception', () => {
  for (const slug of rapidsSlugs) {
    if (staticSlugs.has(slug)) continue;
    assert.ok(
      REGISTERED_WITHOUT_PROGRAM.has(slug),
      `registered occupation ${slug} has no catalog program and no documented exception`,
    );
  }
  for (const slug of REGISTERED_WITHOUT_PROGRAM.keys()) {
    assert.ok(
      rapidsSlugs.has(slug),
      `documented exception ${slug} is no longer a registered occupation — update the mapping`,
    );
  }
});

// ── Program-attached external courses ───────────────────────────────────────
const fastLaunch = JSON.parse(read('data/external-courses/fast-launch.json'));

const providersSource = read('lib/curriculum/approved-providers.ts');
const approvedProviderNames = new Set(
  [...providersSource.matchAll(/name:\s*'([^']+)'/g)].map((m) => m[1]),
);
// Credential bodies and publishers documented in the mapping table as the
// basis for program-attached external courses (exam bodies, federal
// registries, and the platform's own certification-prep sources).
const DOCUMENTED_PARTNERS = new Set([
  'Google',
  'ACT / WorkKeys',
  'ESCO Institute',
  'National Healthcareer Association',
  'FMCSA',
  'IRS',
  'Intuit Academy',
  'Intuit / Certiport',
  'Certiport / Pearson VUE',
  'Cisco Networking Academy',
  'Amazon Web Services',
  'NRF Foundation',
  'Milady',
  'CareerSafe / OSHA',
]);

test('external courses name only approved or documented partners', () => {
  for (const course of fastLaunch) {
    const partner = course.partner_name;
    const ok =
      approvedProviderNames.has(partner) ||
      DOCUMENTED_PARTNERS.has(partner) ||
      [...approvedProviderNames].some((name) => partner.startsWith(name));
    assert.ok(ok, `undocumented partner "${partner}" on "${course.title}"`);
  }
});

// External courses may attach to DB-catalog programs that have no static
// data file; those slugs are documented equivalents in the mapping table.
const DB_ONLY_PROGRAM_SLUGS = new Set([
  'business-operations',
  'customer-service-pro',
  'cybersecurity',
  'data-analytics',
  'electrical',
  'information-technology',
  'plumbing',
  'tax-preparation',
  'welding',
]);

test('external courses attach only to programs that exist', () => {
  for (const course of fastLaunch) {
    for (const slug of course.program_slugs ?? []) {
      assert.ok(
        staticSlugs.has(slug) || DB_ONLY_PROGRAM_SLUGS.has(slug),
        `"${course.title}" attaches to unknown program slug "${slug}"`,
      );
    }
  }
});

test('CareerSafe entries carry no Elevate fee (Dec 13, 2026 reconciliation)', () => {
  const careerSafe = fastLaunch.filter((c) =>
    (c.partner_name ?? '').startsWith('CareerSafe'),
  );
  assert.ok(careerSafe.length >= 2, 'expected the two CareerSafe OSHA entries');
  for (const course of careerSafe) {
    assert.equal(
      course.elevate_fee_cents,
      null,
      `"${course.title}" must not charge an Elevate fee without an authorization record`,
    );
    assert.equal(course.payer_rule, null);
  }
});

// ── Microcourse pricing integrity ───────────────────────────────────────────
test('microcourse marketplace keeps the enforced 50% markup and QuickBooks activation', () => {
  const marketplace = read(
    'supabase/migrations/20260906160000_microcourse_marketplace.sql',
  );
  assert.match(marketplace, /markup_bps integer not null default 5000 check \(markup_bps = 5000\)/);
  const activation = read(
    'supabase/migrations/20261213120000_microcourse_paid_activation_quickbooks.sql',
  );
  assert.match(activation, /microcourses_active_paid_requires_cost/);
  assert.match(activation, /provider_cost_cents > 0/);
});

test('testing center: CareerSafe is not publicly visible and its pricing is not verified-public', () => {
  const capabilities = read('lib/testing/proctoring-capabilities.ts');
  const careersafeBlock = capabilities.slice(
    capabilities.indexOf('careersafe: {'),
    capabilities.indexOf('midland: {'),
  );
  assert.match(careersafeBlock, /publicVisible: false/);
  assert.doesNotMatch(careersafeBlock, /amount: 65/);
  assert.doesNotMatch(careersafeBlock, /amount: 185/);
  const publicPricing = read('lib/testing/public-pricing.ts');
  const verifiedList = publicPricing.slice(
    publicPricing.indexOf('Object.fromEntries'),
    publicPricing.indexOf(']).map'),
  );
  assert.doesNotMatch(verifiedList, /^\s*'careersafe',$/m);
});

test('EPA testing copy reflects confirmed Mainstream approval', () => {
  const capabilities = read('lib/testing/proctoring-capabilities.ts');
  assert.doesNotMatch(capabilities, /Mainstream Engineering approval is still being verified/);
  assert.match(capabilities, /confirmed Mainstream Engineering \(EPATest\) testing-center approval/);
  const partners = read('lib/testing/epa-partners.ts');
  assert.match(partners, /status: 'active'/);
});
