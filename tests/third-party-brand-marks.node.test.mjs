import test from 'node:test';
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
// come back.
//
// Out of scope by design: internal-docs/ and docs/ are internal archives,
// not site source; scripts/download-partner-logos.mjs is a dormant,
// non-runnable historical script that produces no site output.

const repoRoot = fileURLToPath(new URL('..', import.meta.url));

const SCAN_ROOTS = ['apps', 'components', 'lib', 'data', 'content'];
const TEXT_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.jsx', '.json', '.md', '.mdx']);
const SKIP_DIRS = new Set(['node_modules', '.next', '.git', '.turbo', 'dist', 'out']);

// Files that are allowed to name Coursera because they ENFORCE the ban
// (blocklist filters), plus one legacy editorial blog mention that names
// course platforms in prose — it carries no logo and no endorsement slot,
// and is tracked as an owner decision, not a display surface.
const COURSERA_ALLOWLIST = new Map([
  [
    'apps/admin/app/api/admin/programs/[programId]/external-courses/route.ts',
    'enforcement: rejects Coursera-linked external courses',
  ],
  [
    'apps/marketing/app/api/programs/[program]/external-courses/route.ts',
    'enforcement: filters Coursera-linked external courses',
  ],
  [
    'apps/lms/app/lms/(app)/dashboard/page.tsx',
    'enforcement: filters Coursera-linked external courses',
  ],
  [
    'lib/curriculum/blueprints/index.ts',
    'enforcement: sanitizes Coursera-linked courses out of every blueprint',
  ],
  [
    'apps/marketing/app/programs/[program]/training/page.tsx',
    'enforcement: filters Coursera-linked external courses before rendering partner cards',
  ],
  [
    'content/blog/durable-posts.ts',
    'legacy editorial blog prose (no logo, no endorsement slot) — owner decision tracked separately',
  ],
]);

const ENFORCEMENT_FILES = [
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
    assert.match(source, /coursera/i, `${rel} no longer enforces the Coursera block`);
  }
});

test('the learner training page filters blocked external training before rendering', () => {
  const source = readFileSync(
    join(repoRoot, 'apps/marketing/app/programs/[program]/training/page.tsx'),
    'utf8',
  );
  assert.match(source, /function isBlockedExternalTraining/);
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

test('no public asset filename carries a blocked third-party mark', () => {
  const offenders = publicAssetFiles().filter((rel) => /coursera|microsoft-logo/i.test(rel));
  assert.deepEqual(offenders, [], `Blocked brand asset filenames: ${offenders.join(', ')}`);
});
