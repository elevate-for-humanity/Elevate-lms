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

// ── Automotive Technician: its own program, corrected (Dec 13, 2026) ─────
// Elizabeth Greene established on Dec 13, 2026 that Automotive Technician
// EXISTS in production data (one submitted application) as its own
// program, separate from Diesel Mechanic, and reversed the same-morning
// repoint the same day: no alias, no redirect — the program stands on its
// own record, corrected, and stays active. The live page's copy ($9,500,
// "ASE certification", "Delivered directly by Elevate") comes from the
// production programs row and matches no approved record; code surfaces
// must not repeat those claims (the row itself is corrected through the
// parent route). Diesel Mechanic's canonical facts (Elizabeth, Dec 13,
// 2026): $5,500 tuition, partner-delivered, ASE T-Series exam prep,
// 12 weeks.

test('automotive-technician is its own active program in every registry', () => {
  const registry = read('lib/program-registry.ts');
  assert.match(
    registry,
    /\{\s*slug: 'automotive-technician', name: 'Automotive Technician',[^}]*active: true/,
    'program-registry must carry automotive-technician as its own active program',
  );
  const systemRegistry = read('lib/platform/system-registry.ts');
  assert.match(
    systemRegistry,
    /slug: 'automotive-technician'/,
    'system registry must carry automotive-technician as its own program',
  );
  const routeRegistry = read('lib/navigation/public-route-registry.ts');
  assert.match(
    routeRegistry,
    /path: '\/programs\/automotive-technician'/,
    'public route registry (and therefore the sitemap) must list the automotive-technician URL',
  );
});

test('no alias resolves automotive-technician to diesel-mechanic', () => {
  assert.doesNotMatch(
    read('lib/program-registry.ts'),
    /'automotive-technician':\s*'diesel-mechanic'/,
    'program-registry PROGRAM_SLUG_ALIASES must not repoint automotive-technician to diesel-mechanic',
  );
  const slugModule = read('lib/programs/slug.ts');
  assert.doesNotMatch(
    slugModule,
    /'automotive-technician':\s*'diesel-mechanic'/,
    'intake/DB SLUG_ALIASES must not repoint the automotive slug to diesel-mechanic',
  );
  assert.doesNotMatch(
    slugModule,
    /'automotive technician':\s*'diesel-mechanic'/,
    'intake/DB SLUG_ALIASES must not repoint the automotive display name to diesel-mechanic',
  );
});

test('the public program page loader still resolves the Dec 7 registry aliases', () => {
  const loader = read('lib/programs/load-program-page.ts');
  assert.match(
    loader,
    /PROGRAM_SLUG_ALIASES/,
    'loadProgramForPage must keep resolving the Dec 7, 2026 registry aliases before lookup',
  );
});

test('automotive hero banner, image entries, and admin listing are restored', () => {
  for (const rel of ['public/data/hero-banners.json', 'apps/marketing/public/data/hero-banners.json']) {
    assert.match(
      read(rel),
      /"automotive-technician"\s*:/,
      `${rel} must carry the hero banner for automotive-technician`,
    );
  }
  assert.match(
    read('lib/images/programImages.ts'),
    /'automotive-technician':\s*\{/,
    'program image map must carry an entry for automotive-technician',
  );
  assert.match(
    read('apps/marketing/app/programs/skilled-trades/SkilledTradesPageClient.tsx'),
    /'automotive-technician':/,
    'skilled-trades image map must carry an entry for automotive-technician',
  );
  const admin = read('apps/admin/app/api/admin/ai-assistant/route.ts');
  assert.match(
    admin,
    /Automotive Technician/,
    'admin AI assistant must list Automotive Technician as its own program',
  );
  assert.doesNotMatch(
    admin,
    /Automotive Technician — \$/,
    'admin AI assistant must not quote a price for Automotive Technician from code — its record is the system of record',
  );
});

test('diesel mechanic facts are canonical wherever code states them', () => {
  const admin = read('apps/admin/app/api/admin/ai-assistant/route.ts');
  assert.match(
    admin,
    /Diesel Mechanic — \$5,500 — 12 weeks/,
    'admin AI assistant must quote Diesel Mechanic at the canonical $5,500 / 12 weeks',
  );
  assert.doesNotMatch(
    admin,
    /Diesel Mechanic — \$9,500/,
    'admin AI assistant must not quote the superseded $9,500 Diesel figure',
  );
  const tpp = read('lib/documents/generate-tpp-overview-pdf.ts');
  const dieselLine = tpp.split('\n').find((line) => line.includes("'Diesel Mechanic'"));
  assert.ok(dieselLine, 'TPP overview must list Diesel Mechanic');
  assert.match(dieselLine, /\$5,500/, 'TPP overview must price Diesel Mechanic at $5,500');
  assert.match(dieselLine, /ASE T-Series Exam Prep/, 'TPP overview must describe Diesel as ASE T-Series exam prep');
  assert.doesNotMatch(dieselLine, /\$4,500/, 'TPP overview must not carry the superseded $4,500 Diesel figure');
  assert.doesNotMatch(dieselLine, /ASE Student Certification/, 'TPP overview must not call Diesel an ASE certification');
  const diesel = read('data/programs/diesel-mechanic.ts');
  assert.match(diesel, /selfPayCost: '\$5,500'/, 'Diesel program record must price at $5,500');
  assert.match(diesel, /deliveredBy: 'Partner'/, 'Diesel program record must be partner-delivered');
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
