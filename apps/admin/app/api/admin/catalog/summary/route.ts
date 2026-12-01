import { NextResponse } from 'next/server';
import { apiRequireRoles } from '@/lib/admin/guards';
import { getCatalogDataClient } from '@/lib/admin/catalog-access';
import { loadAdminProgramCatalog, catalogGroups } from '@/lib/admin/program-catalog';
import { catalogPdf, catalogHtml } from '@/lib/admin/catalog-downloads';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { withApiAudit } from '@/lib/audit/withApiAudit';

export const dynamic = 'force-dynamic';
async function _GET(request: Request) {
  const rateLimited = await applyRateLimit(request, 'api');
  if (rateLimited) return rateLimited;
  const auth = await apiRequireRoles(request, ['admin', 'staff']);
  if (auth.error) return auth.error;
  const format = new URL(request.url).searchParams.get('format') || 'json';
  if (!['json', 'pdf', 'html'].includes(format))
    return NextResponse.json({ error: 'Unsupported catalog format' }, { status: 400 });
  let programs;
  try {
    programs = await loadAdminProgramCatalog(await getCatalogDataClient(auth));
  } catch {
    return NextResponse.json({ error: 'Catalog data unavailable' }, { status: 503 });
  }
  if (format === 'pdf')
    return new NextResponse(Buffer.from(await catalogPdf(programs, true)), {
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': 'attachment; filename="elevate-program-summary.pdf"',
        'Cache-Control': 'private, no-store',
      },
    });
  if (format === 'html')
    return new NextResponse(catalogHtml(programs, true), {
      headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'private, no-store' },
    });

  return NextResponse.json(
    {
      totalPrograms: programs.length,
      categories: catalogGroups(programs).map(([category, rows]) => ({
        category,
        count: rows.length,
      })),
      scope: 'Published programs; archived and QA records excluded',
      generatedAt: new Date().toISOString(),
    },
    { headers: { 'Cache-Control': 'private, no-store' } },
  );
}
export const GET = withApiAudit('/api/admin/catalog/summary', _GET);
