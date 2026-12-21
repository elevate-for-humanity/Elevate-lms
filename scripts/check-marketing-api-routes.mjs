#!/usr/bin/env node
/**
 * Shell-audit guard (M1, 2026-12-12): every literal fetch('/api/…') in the
 * marketing app must resolve to a route handler in apps/marketing/app/api.
 * Dynamic segments ([id]) match any single path segment.
 *
 * Usage: node scripts/check-marketing-api-routes.mjs [--strict]
 * Without --strict it reports missing endpoints and exits 0 (the known
 * remainder is tracked in the shell audit); with --strict it exits 1.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const appDir = join(root, 'apps/marketing/app');
const apiDir = join(appDir, 'api');

function walk(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) walk(path, out);
    else out.push(path);
  }
  return out;
}

// Route patterns from app/api/**/route.ts(x)
const patterns = walk(apiDir)
  .filter((f) => /route\.tsx?$/.test(f))
  .map((f) => relative(apiDir, f).split('/').slice(0, -1))
  .map((segments) => ['api', ...segments]);

function resolves(pathname) {
  const segments = pathname.split('/').filter(Boolean);
  return patterns.some(
    (pattern) =>
      pattern.length === segments.length &&
      pattern.every((seg, i) => seg.startsWith('[') || seg === segments[i]),
  );
}

const missing = new Map();
for (const file of walk(appDir).filter((f) => /\.tsx?$/.test(f))) {
  const text = readFileSync(file, 'utf8');
  for (const match of text.matchAll(/fetch\(\s*[`'"](\/api\/[^`'"?${}]+)/g)) {
    // Template literals that continue with ${…} are dynamic; the literal
    // prefix alone is not an endpoint.
    if (text.startsWith('${', match.index + match[0].length)) continue;
    const pathname = match[1].replace(/\/$/, '');
    if (!resolves(pathname)) {
      if (!missing.has(pathname)) missing.set(pathname, []);
      missing.get(pathname).push(relative(root, file));
    }
  }
}

if (missing.size === 0) {
  console.log('OK: every literal /api fetch in apps/marketing resolves to a route handler.');
} else {
  console.log(`Missing marketing API endpoints (${missing.size}):`);
  for (const [pathname, files] of [...missing.entries()].sort()) {
    console.log(`  ${pathname}  <- ${[...new Set(files)].join(', ')}`);
  }
  if (process.argv.includes('--strict')) process.exit(1);
}
