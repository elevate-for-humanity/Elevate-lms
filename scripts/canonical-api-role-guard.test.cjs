'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { hasCanonicalRoleGuardBeforeWrites: proven } = require('./canonical-api-role-guard.cjs');

const imported = "import { apiRequireRoles } from '@/lib/admin/guards';";
const guard = "const auth = await apiRequireRoles(request, ['admin', 'staff']);";
const denial = 'if (auth.error) return auth.error;';
const write = "await db.from('private_records').upsert({ user_id: auth.user.id });";
const route = body => `${imported}\nexport async function POST(request: Request) { ${body} }`;

test('canonical roles proof accepts actual guard and denial before protected writes', () => {
  assert.equal(proven(route(`${guard} ${denial} ${write}`)), true);
  assert.equal(proven(route(`try { ${guard} if (auth.error) { return auth.error; } ${write} } catch { return unavailable(); }`)), true);
  assert.equal(proven(route(`${guard} ${denial} ${write}`).replaceAll('apiRequireRoles', 'authorize').replace('{ authorize }', '{ apiRequireRoles as authorize }')), true);
  assert.equal(proven(readFileSync('apps/admin/app/api/admin/script-acknowledgment/route.ts', 'utf8')), true);
});

test('unused, comment, spoofed, unawaited and unchecked guards fail closed', () => {
  for (const body of [
    write,
    `// ${guard}\n// ${denial}\n${write}`,
    `const quoted = ${JSON.stringify(guard + denial)}; ${write}`,
    `${guard} ${write}`,
    `${guard} if (auth.error) log(auth.error); ${write}`,
    `${guard} if (auth.error) return null; ${write}`,
    `${write} ${guard} ${denial}`,
    `${guard.replace('await ', '')} ${denial} ${write}`,
    `if (enabled) { ${guard} ${denial} } ${write}`,
    `const auth = await apiRequireRoles(request, []); ${denial} ${write}`,
    `const auth = await apiRequireRoles(request, ['admin']).catch(() => ({})); ${denial} ${write}`,
    `function apiRequireRoles() { return {}; } ${guard} ${denial} ${write}`,
  ]) assert.equal(proven(route(body)), false, body);
  assert.equal(proven(route(`${guard} ${denial} ${write}`).replace('@/lib/admin/guards', './spoofed')), false);
  assert.equal(proven(route(`${guard} ${denial} ${write}`).replace('request: Request', 'request: Request, apiRequireRoles: Function')), false);
});

test('a guard for one handler cannot certify another handler or a prior data read', () => {
  assert.equal(proven(route(`${guard} ${denial} ${write}`) + `\nexport async function PUT() { ${write} }`), false);
  assert.equal(proven(route(`await db.from('private_records').select('*'); ${guard} ${denial} ${write}`)), false);
  assert.equal(proven(route(`await requireAdminClient(); ${guard} ${denial} ${write}`)), false);
  assert.equal(proven(route(`${guard} ${denial} ${write}`) + "\nconst leaked = db.from('private_records').select('*');"), false);
  assert.equal(proven(route(`${guard} ${denial} ${write}`).replace('request: Request', "request = db.from('private_records').select('*')")), false);
});
