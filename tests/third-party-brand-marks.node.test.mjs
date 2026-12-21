import test from 'node:test';
import { isBlockedExternalTraining } from '../lib/curriculum/external-training-policy.mjs';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

// Third-party brand-mark regression pin (Dec 13, 2026).
//
// Platform policy: Coursera-linked training is not permitted on the Elevate
// platform, and no third-party logo may be displayed as an endorsement,
// partnership, or content mark unless it is an authorized attribution.
// This test fails if "coursera" (any case) reappears in any site source,
// seed data, or display surface outside the enforcement modules that block
// it, and if the removed unauthorized Microsoft logo assets or references
// come back. It also fails if the hand-drawn ASE label removed on
// Dec 13, 2026 (owner-approved follow-up) is re-created or referenced:
// ASE exam preparation is program content, but no ASE logo asset may be
// displayed without authorization evidence.
//
// Out of scope by design: internal-docs/ and docs/ are internal archives,
// not site source; scripts/download-partner-logos.mjs is a dormant,
// non-runnable historical script that produces no site output.

const repoRoot = fileURLToPath(new URL('..', import.meta.url));

const SCAN_ROOTS = ['apps', 'components', 'lib', 'data', 'content'];
const TEXT_EXTENSIONS = new Set(['.ts', '.tsx', '.mjs', '.js', '.jsx', '.json', '.md', '.mdx']);
const SKIP_DIRS = new Set(['node_modules', '.next', '.git', '.turbo', 'dist', 'out']);

// Only the shared policy may name the restricted training service.
const COURSERA_ALLOWLIST = new Set(['lib/curriculum/external-training-policy.mjs']);

const ENFORCEMENT_FILES = [
  'apps/admin/app/api/admin/programs/[programId]/external-courses/[itemId]/completions/route.ts',
  'apps/admin/app/api/admin/programs/[programId]/external-courses/[itemId]/route.ts',
  'apps/admin/app/programs/[code]/manage/page.tsx',
  'apps/admin/app/api/admin/external-modules/[id]/approve/route.ts',
  'apps/admin/app/api/admin/external-course-completions/[id]/approve/route.ts',
  'apps/admin/app/external-course-completions/page.tsx',
  'apps/admin/app/external-course-completions/CompletionApprovalCard.tsx',
  'apps/marketing/app/api/programs/[program]/external-courses/[courseId]/complete/route.ts',
  'apps/admin/app/api/admin/programs/[programId]/external-courses/route.ts',
  'apps/marketing/app/api/programs/[program]/external-courses/route.ts',
  'apps/lms/app/lms/(app)/dashboard/page.tsx',
  'lib/curriculum/blueprints/index.ts',
  'apps/marketing/app/programs/[program]/training/page.tsx',
];

function* walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) yield* walk(join(dir, entry.name));
    } else if (entry.isFile()) {
      yield join(dir, entry.name);
    }
  }
}

function scannedTextFiles() {
  const files = [];
  for (const root of SCAN_ROOTS) {
    const abs = join(repoRoot, root);
    if (!existsSync(abs)) continue;
    for (const file of walk(abs)) {
      const dot = file.lastIndexOf('.');
      if (dot !== -1 && TEXT_EXTENSIONS.has(file.slice(dot))) files.push(file);
    }
  }
  return files;
}

function publicAssetFiles() {
  const files = [];
  const roots = ['public', 'apps/marketing/public', 'apps/admin/public', 'apps/lms/public', 'apps/store/public'];
  for (const root of roots) {
    const abs = join(repoRoot, root);
    if (!existsSync(abs)) continue;
    for (const file of walk(abs)) files.push(relative(repoRoot, file));
  }
  return files;
}

test('no "coursera" appears in site source outside the enforcement allowlist', () => {
  const offenders = [];
  for (const file of scannedTextFiles()) {
    const rel = relative(repoRoot, file);
    if (COURSERA_ALLOWLIST.has(rel)) continue;
    if (/coursera/i.test(readFileSync(file, 'utf8'))) offenders.push(rel);
  }
  assert.deepEqual(offenders, [], `Coursera reappeared in: ${offenders.join(', ')}`);
});

test('the Coursera enforcement filters are still in place', () => {
  for (const rel of ENFORCEMENT_FILES) {
    const source = readFileSync(join(repoRoot, rel), 'utf8');
    assert.match(source, /import .*isBlockedExternalTraining.*external-training-policy\.mjs/);
    assert.match(source, /isBlockedExternalTraining\(/, `${rel} no longer enforces the Coursera block`);
  }
});

test('the learner training page filters blocked external training before rendering', () => {
  const source = readFileSync(
    join(repoRoot, 'apps/marketing/app/programs/[program]/training/page.tsx'),
    'utf8',
  );
  assert.match(source, /import .*isBlockedExternalTraining.*external-training-policy/);
  assert.match(source, /\.filter\(\(e: any\) => !isBlockedExternalTraining\(e\)\)/);
});

test('the unauthorized Microsoft logo assets and references stay removed', () => {
  assert.equal(existsSync(join(repoRoot, 'public/images/partners/microsoft-logo.svg')), false);
  assert.equal(existsSync(join(repoRoot, 'public/images/partners/microsoft-logo.png')), false);
  const offenders = [];
  for (const file of scannedTextFiles()) {
    if (/microsoft-logo/i.test(readFileSync(file, 'utf8'))) {
      offenders.push(relative(repoRoot, file));
    }
  }
  assert.deepEqual(offenders, [], `microsoft-logo referenced again in: ${offenders.join(', ')}`);
});

test('the unauthorized hand-drawn ASE label asset and references stay removed', () => {
  assert.equal(existsSync(join(repoRoot, 'public/images/partners/ase-label.svg')), false);
  const offenders = [];
  for (const file of scannedTextFiles()) {
    if (/ase-label/i.test(readFileSync(file, 'utf8'))) {
      offenders.push(relative(repoRoot, file));
    }
  }
  assert.deepEqual(offenders, [], `ase-label referenced again in: ${offenders.join(', ')}`);
});

test('no public asset filename carries a blocked third-party mark', () => {
  const offenders = publicAssetFiles().filter((rel) => /coursera|microsoft-logo|ase-label|ase-logo/i.test(rel));
  assert.deepEqual(offenders, [], `Blocked brand asset filenames: ${offenders.join(', ')}`);
});

test('blocked training is caught in course records, nested links, seeds and login messages', () => {
  for (const record of [
    {support_included:[{destination:'https://www.coursera.org/learn'}]},
    {partner_name:'IBM / Coursera'}, {provider:'COURＳERA'}, {url:'https://coursera.org/course'},
    {title:'Coursera Certificate'}, {activation_url:'https://example.org/?to=%2563oursera.org'},
    {login_instructions:'Visit cour&#115;era.org'}, {external_url:'https://grow.google/certificates/it-support/'},
    {enrollment_instructions:'go to cour\u200bsera.org'}, {description:'Cour sera'},
  ]) assert.equal(isBlockedExternalTraining(record),true,JSON.stringify(record));
  const catalog = JSON.parse(readFileSync(join(repoRoot,'data/external-courses/fast-launch.json'),'utf8'));
  assert.equal(catalog.filter(isBlockedExternalTraining).length,0);
  for (const provider of ['IBM SkillsBuild','Microsoft Learn','Cisco Networking Academy','Intuit / Certiport']) {
    assert.ok(catalog.some(row=>row.partner_name===provider),provider);
  }
  assert.equal(isBlockedExternalTraining({description:'Course ratings and course rankings',provider:'Google Workspace'}),false);
});

test('the genuine Mainstream Engineering EPA proctor mark is the registered one', () => {
  // Approved Feb 20, 2026 and supplied Feb 24, 2026 by Mainstream
  // Engineering (EDU mailbox message 19c8fef8a2adee9b). Only the
  // vendor-supplied files may be published — never a re-created seal.
  const registry = readFileSync(join(repoRoot, 'data/vendors/approved-logos.ts'), 'utf8');
  assert.match(registry, /mainstream-epa-proctor-official-provided-2026\.png/);
  assert.equal(
    existsSync(
      join(repoRoot, 'public/images/partners/mainstream-epa-proctor-official-provided-2026.png'),
    ),
    true,
  );
  assert.equal(
    existsSync(
      join(repoRoot, 'public/images/partners/mainstream-epa-proctor-official-provided-2026.jpg'),
    ),
    true,
  );
});

test('placeholder partner graphics stay removed and unreferenced', () => {
  // certiport.svg, act-workkeys.svg, and hsi.svg were generic
  // "IMAGE PLACEHOLDER" graphics that the homepage rendered as if they
  // were those institutions' logos. Removed Dec 13, 2026: no genuine
  // institution-supplied asset exists for them in the repo, and a
  // placeholder must never stand in for a partner mark. The one genuine
  // supplied asset (ACT WorkKeys) renders from
  // act-official-provided-2026.png instead.
  for (const rel of [
    'public/images/partners/certiport.svg',
    'public/images/partners/act-workkeys.svg',
    'public/images/partners/hsi.svg',
  ]) {
    assert.equal(existsSync(join(repoRoot, rel)), false, `${rel} was re-created`);
  }
  const offenders = [];
  for (const file of scannedTextFiles()) {
    if (/certiport\.svg|act-workkeys\.svg|hsi\.svg/.test(readFileSync(file, 'utf8'))) {
      offenders.push(relative(repoRoot, file));
    }
  }
  assert.deepEqual(offenders, [], `placeholder partner graphic referenced again in: ${offenders.join(', ')}`);
  const partnersDir = join(repoRoot, 'public/images/partners');
  for (const name of readdirSync(partnersDir)) {
    if (!name.endsWith('.svg')) continue;
    const content = readFileSync(join(partnersDir, name), 'utf8');
    assert.ok(
      !/IMAGE PLACEHOLDER/i.test(content),
      `public/images/partners/${name} is a placeholder graphic presented as a partner asset`,
    );
  }
});
