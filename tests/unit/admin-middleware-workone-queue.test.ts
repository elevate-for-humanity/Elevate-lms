import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('Admin middleware WorkOne queue policy', () => {
  const middlewareSource = readFileSync(
    join(process.cwd(), 'apps/admin/middleware.ts'),
    'utf8',
  );

  it('admits the queue role set (API_ADMIN_ROLES) to the WorkOne funding queue', () => {
    expect(middlewareSource).toContain("pathname === '/workone-queue'");
    expect(middlewareSource).toContain("pathname.startsWith('/workone-queue/')");
    expect(middlewareSource).toContain('confirm-workone$/.test(pathname)');
    expect(middlewareSource).toContain(') return API_ADMIN_ROLES;');
  });

  it('keeps the staff carve-out as the default for every other Admin route', () => {
    expect(middlewareSource).toContain(
      "return ADMIN_ROLES.filter(role => role !== 'staff');",
    );
    // The queue branch must stay an exception above the default, never a
    // blanket staff grant: no branch may return ADMIN_ROLES (which the
    // shared-entry routes use) for a prefix as broad as '/api/admin'.
    expect(middlewareSource).not.toContain(
      "pathname.startsWith('/api/admin') return",
    );
  });

  it('leaves the page-side policy intact: admin/staff gate plus the January 2027 scope', () => {
    const pageSource = readFileSync(
      join(process.cwd(), 'apps/admin/app/workone-queue/page.tsx'),
      'utf8',
    );
    expect(pageSource).toContain("!['admin', 'staff'].includes(profile.role)");
    expect(pageSource).toContain('WORKONE_ACCESS_START_ISO');
  });

  it('leaves the funding-approval action behind its own apiRequireAdmin gate', () => {
    const routeSource = readFileSync(
      join(
        process.cwd(),
        'apps/admin/app/api/admin/applications/[id]/confirm-workone/route.ts',
      ),
      'utf8',
    );
    expect(routeSource).toContain('apiRequireAdmin(request)');
  });
});
