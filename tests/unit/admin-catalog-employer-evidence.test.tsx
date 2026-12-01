import { beforeEach, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { PDFDocument } from 'pdf-lib';
import JSZip from 'jszip';
import { NextRequest } from 'next/server';
const state = vi.hoisted(() => ({
  programs: [] as Record<string, unknown>[],
  employers: [] as Record<string, unknown>[],
  failed: false,
  role: 'admin',
  effectiveRoles: ['admin'] as string[],
  scoped: vi.fn(),
  user: true,
  privileged: vi.fn(),
}));
vi.mock('@/lib/auth/require-role', () => ({
  requireRole: async () => ({ effectiveRoles: state.effectiveRoles }),
}));
vi.mock('@/lib/admin/guards', () => ({
  apiRequireRoles: async () => ({
    effectiveRoles: state.effectiveRoles,
    user: state.user ? {id:'verified-caller',email:null} : null,
    error: !state.user
      ? new Response('Unauthorized', { status: 401 })
      : !state.effectiveRoles.some((role) => ['admin', 'super_admin', 'staff'].includes(role))
        ? new Response('Forbidden', { status: 403 })
        : undefined,
  }),
}));
vi.mock('@/lib/supabase/admin', () => ({ requireAdminClient: state.privileged }));
vi.mock('@/lib/supabase/server', () => ({ createClient: state.scoped }));
vi.mock('@/lib/api/withRateLimit', () => ({ applyRateLimit: async () => null }));
vi.mock('@/lib/audit/withApiAudit', () => ({
  withApiAudit: (_path: string, handler: unknown) => handler,
}));
import {
  loadAdminProgramCatalog,
  catalogGroups,
  catalogTrainingHours,
} from '@/lib/admin/program-catalog';
import { employerDuplicateCandidates, isTestLabeledEmployer } from '@/lib/admin/employer-directory';
import { catalogCsv, catalogXlsx } from '@/lib/admin/catalog-downloads';
import CatalogPage from '@/apps/admin/app/programs/catalog/page';
import EmployersPage from '@/apps/admin/app/employers/page';
import { GET as fullCatalog } from '@/apps/admin/app/api/admin/catalog/full/route';
import { GET as summaryCatalog } from '@/apps/admin/app/api/admin/catalog/summary/route';
import { GET as exportCatalog } from '@/apps/admin/app/api/admin/catalog/export/route';
function database() {
  return {
    from(table: string) {
      let start = 0,
        end = Infinity;
      const query = {
        select: () => query,
        order: () => query,
        range: (a: number, b: number) => {
          start = a;
          end = b;
          return query;
        },
        then: (resolve: (v: unknown) => unknown) =>
          Promise.resolve({
            data: (table === 'programs' ? state.programs : state.employers).slice(start, end + 1),
            error: state.failed ? { message: 'unavailable' } : null,
          }).then(resolve),
      };
      return query;
    },
  };
}
beforeEach(() => {
  state.programs = [
    {
      id: 'beauty',
      slug: 'barber',
      title: 'Barber',
      category: 'beauty',
      published: true,
      status: 'active',
      training_hours: 260,
      updated_at: '2026-11-21',
    },
    {
      id: 'healthcare',
      slug: 'cna',
      title: 'CNA',
      category: 'Healthcare',
      published: true,
      status: 'active',
      training_hours: null,
      credential: null,
    },
    {
      id: 'healthcare-two',
      slug: 'cpr',
      title: 'CPR',
      category: 'healthcare',
      published: true,
      status: 'active',
      training_hours: 10,
    },
    {
      id: 'hospitality',
      slug: 'servsafe',
      title: 'ServSafe',
      category: 'hospitality',
      published: true,
      status: 'active',
      training_hours: 0,
    },
    {
      id: 'draft',
      slug: 'draft',
      title: 'Unpublished draft',
      category: 'business',
      published: false,
      status: 'draft',
    },
    {
      id: 'archived',
      slug: 'old',
      title: 'Retired program',
      category: 'healthcare',
      published: true,
      status: 'archived',
    },
    {
      id: 'qa',
      slug: 'qa-fixture',
      title: 'Fixture',
      category: 'qa',
      published: true,
      status: 'active',
    },
  ];
  state.employers = [
    { id: 'fixture', business_name: 'Test Employer', approved: false },
    { id: 'first', business_name: 'Prestige', contact_email: 'contact@real.org' },
    { id: 'second', business_name: 'Prestige', contact_email: 'contact@real.org' },
    { id: 'real', business_name: 'Testing Equipment Partners', contact_email: 'office@real.org' },
  ];
  state.failed = false;
  state.role = 'admin';
  state.effectiveRoles = ['admin'];
  state.scoped.mockReset().mockResolvedValue(database());
  state.user = true;
  state.privileged.mockReset().mockResolvedValue(database());
});
it('groups all recorded categories once and excludes unpublished, archived and explicit QA programs', async () => {
  const programs = await loadAdminProgramCatalog(await state.privileged());
  expect(programs).toHaveLength(4);
  expect(catalogGroups(programs).map(([name, rows]) => [name, rows.length])).toEqual([
    ['beauty', 1],
    ['healthcare', 2],
    ['hospitality', 1],
  ]);
  expect(catalogTrainingHours(programs[1])).toBeNull();
  const html = renderToStaticMarkup(await CatalogPage());
  expect(html).toContain('beauty (1 programs)');
  expect(html).toContain('healthcare (2 programs)');
  expect(html).toContain('Hours not recorded');
  expect(html).toContain('11/20/2026');
  expect(html).not.toContain('Unpublished draft');
  expect(html).toContain('/api/admin/catalog/full?format=html');
});
it('loads every catalog page instead of silently truncating at an API row cap', async () => {
  state.programs = Array.from({ length: 1001 }, (_, i) => ({
    id: String(i),
    slug: `program-${i}`,
    title: `Program ${i}`,
    published: true,
    status: 'active',
  }));
  expect(await loadAdminProgramCatalog(await state.privileged())).toHaveLength(1001);
});
it('keeps failed catalog and employer reads visible rather than claiming zero records', async () => {
  state.failed = true;
  expect(renderToStaticMarkup(await CatalogPage())).toContain('Program catalog unavailable');
  expect(
    renderToStaticMarkup(await EmployersPage({ searchParams: Promise.resolve({}) })),
  ).toContain('Employers unavailable');
  const response = await exportCatalog(
    new Request('https://admin.elevateforhumanity.org/api/admin/catalog/export'),
  );
  expect(response.status).toBe(503);
});
it('hides reserved test-labeled employers, preserves possible duplicate IDs and offers audit visibility', async () => {
  expect(isTestLabeledEmployer(state.employers[0])).toBe(true);
  expect(isTestLabeledEmployer(state.employers[3])).toBe(false);
  expect([...employerDuplicateCandidates(state.employers)]).toEqual(['first', 'second']);
  const html = renderToStaticMarkup(await EmployersPage({ searchParams: Promise.resolve({}) }));
  expect(html).not.toContain('Test Employer');
  expect(html).toContain('/employers/first');
  expect(html).toContain('/employers/second');
  expect(html).toContain('Include test-labeled records (1)');
  expect(html).toContain('Possible duplicate');
  const audit = renderToStaticMarkup(
    await EmployersPage({ searchParams: Promise.resolve({ include_test: '1' }) }),
  );
  expect(audit).toContain('Test Employer');
  expect(state.employers).toHaveLength(4);
});
it('returns actual parseable PDF bytes from both PDF download links', async () => {
  for (const [handler, url] of [
    [fullCatalog, 'full'],
    [summaryCatalog, 'summary'],
  ] as const) {
    const response = await handler(
      new NextRequest(`https://admin.elevateforhumanity.org/api/admin/catalog/${url}?format=pdf`),
    );
    expect(response.headers.get('content-type')).toBe('application/pdf');
    const bytes = new Uint8Array(await response.arrayBuffer());
    expect(Buffer.from(bytes).subarray(0, 5).toString()).toBe('%PDF-');
    expect((await PDFDocument.load(bytes)).getPageCount()).toBeGreaterThan(0);
  }
});
it('returns an OOXML ZIP workbook with typed numeric cells, not TSV labeled as XLSX', async () => {
  const programs = await loadAdminProgramCatalog(await state.privileged());
  const zip = await JSZip.loadAsync(Buffer.from(await catalogXlsx(programs)));
  expect(zip.file('xl/workbook.xml')).not.toBeNull();
  const sheet = await zip.file('xl/worksheets/sheet1.xml')!.async('string');
  expect(sheet).toContain('<c r="H2"><v>260</v></c>');
  expect(sheet).toContain('inlineStr');
  expect(sheet).not.toContain('Unpublished draft');
  const response = await exportCatalog(
    new Request('https://admin.elevateforhumanity.org/api/admin/catalog/export?format=xlsx'),
  );
  expect(
    Buffer.from(await response.arrayBuffer())
      .subarray(0, 2)
      .toString(),
  ).toBe('PK');
});
it('escapes recorded CSV text and prevents spreadsheet formula execution', async () => {
  const rows = await loadAdminProgramCatalog(await state.privileged());
  rows[0].title = '=SUM(1,2)';
  expect(catalogCsv(rows)).toContain('"\'=SUM(1,2)"');
});
it('denies unauthorized catalog access before creating a privileged data client', async () => {
  state.role = 'student';
  state.effectiveRoles = ['student'];
  expect(
    (
      await exportCatalog(
        new Request('https://admin.elevateforhumanity.org/api/admin/catalog/export'),
      )
    ).status,
  ).toBe(403);
  expect(state.privileged).not.toHaveBeenCalled();
  state.user = false;
  expect(
    (
      await fullCatalog(
        new NextRequest('https://admin.elevateforhumanity.org/api/admin/catalog/full'),
      )
    ).status,
  ).toBe(401);
  expect(state.privileged).not.toHaveBeenCalled();
});

it('keeps staff catalog reads on their scoped session and ignores stale raw admin roles', async () => {
  state.effectiveRoles = ['staff'];
  state.privileged.mockClear();
  const allowed = await exportCatalog(
    new Request('https://admin.elevateforhumanity.org/api/admin/catalog/export'),
  );
  expect(allowed.status).toBe(200);
  expect(state.scoped).toHaveBeenCalled();
  expect(state.privileged).not.toHaveBeenCalled();
  // An archived Host Shop's effective roles override a stale raw admin label.
  state.role = 'admin';
  state.effectiveRoles = ['host_shop'];
  state.scoped.mockClear();
  const denied = await exportCatalog(
    new Request('https://admin.elevateforhumanity.org/api/admin/catalog/export'),
  );
  expect(denied.status).toBe(403);
  expect(state.privileged).not.toHaveBeenCalled();
  expect(state.scoped).not.toHaveBeenCalled();
});
