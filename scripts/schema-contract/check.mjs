// Schema-contract gate.
//
// Why this exists: production defects kept coming from code written against a
// schema that does not exist — a select() of `created_at` on
// website_publications (production has `published_at`), ELLIE's gap scanner
// querying `course_quizzes` / `course_media` (production has `quizzes` /
// `course_media_assets`). Nothing in the release path compared the schema the
// code references against the schema production actually has. This gate does.
//
// What it checks (v1 scope, deliberately narrow and deterministic):
//   * every literal `.from('<table>')` in runtime code (apps/, lib/,
//     components/, supabase/functions/) names a table or view that exists in
//     the production schema contract;
//   * the first literal `.select('<cols>')` chained after each `.from()`
//     names only columns that exist on that table (nested `relation(cols)`
//     heads must name a real table/view; aggregates are ignored).
// The contract is production-schema.json (a snapshot of production
// information_schema — production is the truth on this platform, the repo
// migration ledger is known to lag it) UNION any table/column a migration in
// supabase/migrations/ creates, so a reference to an object added by a
// migration in the same release does not false-positive.
//
// Exemptions live in allowlist.json, per file, each with a reason. An
// exemption is a documented, auditable decision (e.g. a module the platform
// sweep proved has zero importers); it is never a wildcard.
//
// Refresh the snapshot from production with refresh-snapshot.sql (see
// README.md) whenever production schema changes outside a repo migration.

import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCAN_ROOTS = ['apps', 'lib', 'components', 'supabase/functions'];
const CODE_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mts', '.cts', '.mjs', '.cjs']);
const SKIP_DIRS = new Set(['node_modules', '.next', 'dist', 'build', 'coverage', '.turbo', 'out']);
const AGGREGATES = new Set(['count', 'sum', 'avg', 'min', 'max']);

function isTestPath(relPath) {
  const parts = relPath.split('/');
  return parts.some((p) => p === 'tests' || p === '__tests__' || p === 'test')
    || /\.(test|spec)\.[a-z]+$/.test(relPath);
}

function listCodeFiles(root) {
  const files = [];
  for (const scanRoot of SCAN_ROOTS) {
    const base = join(root, scanRoot);
    if (!existsSync(base)) continue;
    const walk = (dir) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (entry.isDirectory()) {
          if (!SKIP_DIRS.has(entry.name)) walk(join(dir, entry.name));
        } else if (entry.isFile()) {
          const dot = entry.name.lastIndexOf('.');
          if (dot > 0 && CODE_EXTENSIONS.has(entry.name.slice(dot))) {
            files.push(join(dir, entry.name));
          }
        }
      }
    };
    walk(base);
  }
  return files;
}

// Read a string literal starting at index i (src[i] is the quote char).
// Returns { value, end } or null.
function readStringLiteral(src, i) {
  const quote = src[i];
  if (quote !== "'" && quote !== '"' && quote !== '`') return null;
  let out = '';
  for (let j = i + 1; j < src.length; j++) {
    const ch = src[j];
    if (ch === '\\') { out += src[j + 1] ?? ''; j++; continue; }
    if (ch === quote) return { value: out, end: j + 1 };
    if (quote === '`' && ch === '$' && src[j + 1] === '{') return null; // dynamic
    out += ch;
  }
  return null;
}

// Split a PostgREST select list on top-level commas.
function splitTopLevel(list) {
  const parts = [];
  let depth = 0;
  let current = '';
  let quote = null;
  for (let i = 0; i < list.length; i++) {
    const ch = list[i];
    if (quote) {
      current += ch;
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') { quote = ch; current += ch; continue; }
    if (ch === '(' || ch === '[') depth++;
    if (ch === ')' || ch === ']') depth--;
    if (ch === ',' && depth === 0) { parts.push(current); current = ''; continue; }
    current += ch;
  }
  if (current.trim()) parts.push(current);
  return parts;
}

const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;

// Parse one select list into { columns: [name], relations: [name] }.
export function parseSelectList(list) {
  const columns = [];
  const relations = [];
  for (const raw of splitTopLevel(list)) {
    let item = raw.trim();
    if (!item || item === '*') continue;
    if (item.startsWith('!')) continue;
    // Alias form: alias:rest (single colon, not a :: cast).
    const aliasMatch = item.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*:\s*(?!\:)([\s\S]+)$/);
    if (aliasMatch) item = aliasMatch[2].trim();
    const parenAt = item.indexOf('(');
    if (parenAt >= 0) {
      let head = item.slice(0, parenAt).split('!')[0].trim().replace(/^"|"$/g, '');
      if (IDENT.test(head) && !AGGREGATES.has(head)) relations.push(head);
      continue;
    }
    item = item.split('::')[0].trim().replace(/^"|"$/g, '');
    if (item.includes('.')) item = item.split('.').pop();
    if (item === 'count') continue;
    if (IDENT.test(item)) columns.push(item);
  }
  return { columns, relations };
}

const FROM_RE = /\.from\s*\(/g;

// Extract { table, line, select } references from one source file's text.
export function extractReferences(src) {
  const refs = [];
  FROM_RE.lastIndex = 0;
  let match;
  while ((match = FROM_RE.exec(src)) !== null) {
    // Skip storage bucket access: supabase.storage.from('bucket').
    const before = src.slice(Math.max(0, match.index - 24), match.index);
    if (/storage\s*$/.test(before)) continue;
    let i = match.index + match[0].length;
    while (i < src.length && /\s/.test(src[i])) i++;
    const literal = readStringLiteral(src, i);
    if (!literal) continue;
    const table = literal.value;
    if (!IDENT.test(table)) continue;
    const line = src.slice(0, match.index).split('\n').length;
    // First .select('...') chained within the following window.
    let select = null;
    const window = src.slice(literal.end, literal.end + 1500);
    const selectMatch = window.match(/\.select\s*\(/);
    if (selectMatch) {
      let j = selectMatch.index + selectMatch[0].length;
      while (j < window.length && /\s/.test(window[j])) j++;
      const selectLiteral = readStringLiteral(window, j);
      if (selectLiteral) select = selectLiteral.value;
    }
    refs.push({ table, line, select });
  }
  return refs;
}

// Build the effective schema: snapshot UNION migration-created objects.
// Returns { tables: Map<name, Set<columns>|null> } — null columns = unknown
// (column checks skipped for that table).
export function buildEffectiveSchema(snapshot, migrationSqlTexts) {
  const tables = new Map();
  for (const [name, cols] of Object.entries(snapshot.tables ?? {})) {
    tables.set(name, new Set(cols));
  }
  const markUnknown = (name) => { if (!tables.has(name)) tables.set(name, null); };
  const ensure = (name) => {
    if (!tables.has(name) || tables.get(name) === null) tables.set(name, new Set());
    return tables.get(name);
  };
  for (const sql of migrationSqlTexts) {
    const text = sql.replace(/--[^\n]*/g, '');
    for (const m of text.matchAll(/create\s+table\s+(?:if\s+not\s+exists\s+)?(?:"?public"?\.)?"?([a-z_][a-z0-9_]*)"?\s*\(/gi)) {
      const cols = ensure(m[1]);
      // Capture the balanced-paren body and take leading identifiers.
      let depth = 0;
      let body = '';
      for (let i = m.index + m[0].length - 1; i < text.length; i++) {
        if (text[i] === '(') depth++;
        if (text[i] === ')') { depth--; if (depth === 0) break; }
        if (depth >= 1 && i > m.index + m[0].length - 1) body += text[i];
      }
      for (const part of splitTopLevel(body)) {
        const token = part.trim().match(/^"?([A-Za-z_][A-Za-z0-9_]*)"?\s+([A-Za-z]+)/);
        if (!token) continue;
        const first = token[1].toLowerCase();
        if (['primary', 'foreign', 'unique', 'check', 'constraint', 'exclude', 'like', 'key', 'index'].includes(first)) continue;
        cols.add(token[1]);
      }
    }
    for (const m of text.matchAll(/create\s+(?:or\s+replace\s+)?view\s+(?:"?public"?\.)?"?([a-z_][a-z0-9_]*)"?/gi)) {
      markUnknown(m[1]);
    }
    for (const m of text.matchAll(/alter\s+table\s+(?:if\s+exists\s+)?(?:"?public"?\.)?"?([a-z_][a-z0-9_]*)"?\s+add\s+column\s+(?:if\s+not\s+exists\s+)?"?([a-z_][a-z0-9_]*)"?/gi)) {
      ensure(m[1]).add(m[2]);
    }
  }
  return tables;
}

export function loadMigrationSql(root) {
  const dir = join(root, 'supabase', 'migrations');
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith('.sql'))
    .sort()
    .map((f) => readFileSync(join(dir, f), 'utf8'));
}

// Run the check. Returns a list of findings:
// { file, line, kind: 'TABLE_MISSING'|'COLUMN_MISSING'|'RELATION_MISSING', detail }
export function checkTree(root, snapshot, allowlist) {
  const tables = buildEffectiveSchema(snapshot, loadMigrationSql(root));
  const exemptFiles = new Map();
  for (const entry of allowlist?.files ?? []) exemptFiles.set(entry.path, entry.reason ?? '');
  const exemptColumns = new Map();
  for (const entry of allowlist?.columns ?? []) {
    exemptColumns.set(`${entry.table}.${entry.column}`, entry.reason ?? '');
  }
  const findings = [];
  for (const file of listCodeFiles(root)) {
    const relPath = relative(root, file).split(sep).join('/');
    if (isTestPath(relPath)) continue;
    if (exemptFiles.has(relPath)) continue;
    const src = readFileSync(file, 'utf8');
    for (const ref of extractReferences(src)) {
      if (!tables.has(ref.table)) {
        findings.push({ file: relPath, line: ref.line, kind: 'TABLE_MISSING', detail: ref.table });
        continue;
      }
      if (ref.select == null) continue;
      const knownColumns = tables.get(ref.table);
      const { columns, relations } = parseSelectList(ref.select);
      for (const relation of relations) {
        if (!tables.has(relation)) {
          findings.push({ file: relPath, line: ref.line, kind: 'RELATION_MISSING', detail: `${ref.table} -> ${relation}` });
        }
      }
      if (knownColumns === null) continue;
      for (const column of columns) {
        if (!knownColumns.has(column) && !exemptColumns.has(`${ref.table}.${column}`)) {
          findings.push({ file: relPath, line: ref.line, kind: 'COLUMN_MISSING', detail: `${ref.table}.${column}` });
        }
      }
    }
  }
  findings.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.detail.localeCompare(b.detail));
  return findings;
}

function main() {
  const here = fileURLToPath(new URL('.', import.meta.url));
  const rootArg = process.argv.indexOf('--root');
  const root = rootArg >= 0 ? process.argv[rootArg + 1] : join(here, '..', '..');
  const snapshot = JSON.parse(readFileSync(join(here, 'production-schema.json'), 'utf8'));
  const allowlistPath = join(here, 'allowlist.json');
  const allowlist = existsSync(allowlistPath) ? JSON.parse(readFileSync(allowlistPath, 'utf8')) : {};
  const findings = checkTree(root, snapshot, allowlist);
  if (snapshot.generated_at) {
    console.log(`schema-contract: production snapshot generated_at=${snapshot.generated_at}`);
  }
  if (findings.length === 0) {
    console.log('schema-contract: PASS — every table/column referenced by runtime code exists in the production schema contract.');
    return;
  }
  console.error(`schema-contract: FAIL — ${findings.length} reference(s) to schema objects that do not exist in production:`);
  for (const f of findings) console.error(`  ${f.file}:${f.line}  ${f.kind}  ${f.detail}`);
  process.exitCode = 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
