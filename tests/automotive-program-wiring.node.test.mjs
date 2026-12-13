import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Automotive program wiring + ASE claim accuracy (Dec 13, 2026).
//
// Elizabeth Greene directed that the automotive training course be wired
// end to end and that advertised ASE offerings match the records. The
// records establish: ASE Entry-Level test proctoring via BrightShift
// (proctor confirmation, Jun 18, 2026), ASE T-Series exam prep inside the
// Diesel Mechanic program, and no professional A-series administration
// and no $49 ASE fee anywhere. These tests pin the site source to those
// facts and pin the Diesel Mechanic program's catalog/enrollment wiring.

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const read = (rel) => readFileSync(join(repoRoot, rel), 'utf8');

test('Diesel Mechanic is registered in the static program catalog', () => {
  const index = read('data/programs/index.ts');
  assert.match(index, /import \{ DIESEL_MECHANIC \} from '\.\/diesel-mechanic';/);
  assert.match(index, /STATIC_PROGRAMS[\s\S]*?DIESEL_MECHANIC/);
});

test('Diesel Mechanic carries the partner-delivered enrollment wiring', () => {
  const diesel = read('data/programs/diesel-mechanic.ts');
  assert.match(diesel, /deliveryModel: 'partner'/);
  assert.match(diesel, /enrollmentType: 'internal'/);
  // No LMS course content exists for diesel; the record must not promise
  // LMS access by declaring a course slug field.
  assert.doesNotMatch(diesel, /^\s*lmsCourseSlug:/m);
});

test('Diesel Mechanic is an active apply program in the registry', () => {
  const registry = read('lib/program-registry.ts');
  assert.match(
    registry,
    /slug:\s*'diesel-mechanic'[\s\S]{0,200}?active:\s*true/,
  );
});

test('the ASE testing card claims only the evidenced scope', () => {
  const testing = read('components/testing/TestingCenter.tsx');
  assert.match(testing, /National Institute for Automotive Service Excellence/);
  assert.match(testing, /ASE Entry-Level Certification/);
  assert.match(testing, /ASE T-Series Exam Prep/);
  assert.doesNotMatch(testing, /\(NISE\)/);
  assert.doesNotMatch(testing, /examFee: '\$49'/);
  assert.doesNotMatch(testing, /A1 - Engine Repair/);
  assert.doesNotMatch(testing, /A8 - Engine Performance/);
});

// ── Automotive Technician ghost repoint (Dec 13, 2026) ─────────────────────
// The registry carried an active 'automotive-technician' entry with no
// program record behind it; the live /programs/automotive-technician page
// sold a $9,500 "ASE certification" program "delivered directly by
// Elevate" that does not exist. Elizabeth's decision (Dec 13, 2026):
// repoint the ghost to its documented equivalent, Diesel Mechanic
// (partner-delivered, ASE T-Series exam prep) — the same alias mechanism
// the Dec 7, 2026 registry dedupe established for legacy slugs.

test('the ghost slug is not an active program entry anywhere it can sell from', () => {
  const registry = read('lib/program-registry.ts');
  assert.doesNotMatch(
    registry,
    /\{\s*slug: 'automotive-technician',[^}]*active: true/,
    'program-registry must not carry automotive-technician as an active program',
  );
  const systemRegistry = read('lib/platform/system-registry.ts');
  assert.doesNotMatch(
    systemRegistry,
    /slug: 'automotive-technician'/,
    'system registry must not carry the ghost as its own program',
  );
  const routeRegistry = read('lib/navigation/public-route-registry.ts');
  assert.doesNotMatch(
    routeRegistry,
    /path: '\/programs\/automotive-technician'/,
    'public route registry (and therefore the sitemap) must not list the ghost URL',
  );
});

test('automotive-technician resolves to diesel-mechanic in every alias map', () => {
  const registry = read('lib/program-registry.ts');
  assert.match(
    registry,
    /'automotive-technician':\s*'diesel-mechanic'/,
    'program-registry PROGRAM_SLUG_ALIASES must repoint the ghost to diesel-mechanic',
  );
  const slugModule = read('lib/programs/slug.ts');
  assert.match(
    slugModule,
    /'automotive-technician':\s*'diesel-mechanic'/,
    'intake/DB SLUG_ALIASES must repoint the ghost slug to diesel-mechanic',
  );
  assert.match(
    slugModule,
    /'automotive technician':\s*'diesel-mechanic'/,
    'intake/DB SLUG_ALIASES must repoint the ghost display name to diesel-mechanic',
  );
});

test('the public program page loader resolves aliases before lookup', () => {
  const loader = read('lib/programs/load-program-page.ts');
  assert.match(
    loader,
    /PROGRAM_SLUG_ALIASES/,
    'loadProgramForPage must resolve registry aliases so /programs/automotive-technician redirects to the canonical program page',
  );
});

test('no ghost hero banner, image entry, or admin price line survives', () => {
  for (const rel of ['public/data/hero-banners.json', 'apps/marketing/public/data/hero-banners.json']) {
    assert.doesNotMatch(
      read(rel),
      /"automotive-technician"\s*:/,
      `${rel} must not carry a hero banner for the ghost`,
    );
  }
  assert.doesNotMatch(
    read('lib/images/programImages.ts'),
    /'automotive-technician':\s*\{/,
    'program image map must not carry an entry for the ghost',
  );
  assert.doesNotMatch(
    read('apps/marketing/app/programs/skilled-trades/SkilledTradesPageClient.tsx'),
    /'automotive-technician':/,
    'skilled-trades image map must not carry an entry for the ghost',
  );
  assert.doesNotMatch(
    read('apps/admin/app/api/admin/ai-assistant/route.ts'),
    /Automotive Technician — \$9,500/,
    'admin AI assistant must not quote the ghost program or its invented price',
  );
});

test('the standards page advertises only integrations with implementations', () => {
  const page = read('apps/marketing/app/platform/standards/page.tsx');
  const start = page.indexOf('const integrationPartners');
  const end = page.indexOf('];', start);
  assert.ok(start !== -1 && end !== -1, 'integrationPartners array not found');
  const block = page.slice(start, end);
  assert.match(block, /Zoom/);
  assert.match(block, /Salesforce/);
  assert.match(block, /Google Workspace/);
  assert.match(block, /Microsoft Teams/);
  assert.doesNotMatch(block, /Workday/);
  assert.doesNotMatch(block, /'ADP'/);
  assert.doesNotMatch(block, /LinkedIn Learning/);
  assert.doesNotMatch(block, /Articulate/);
});
