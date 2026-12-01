import { NextResponse } from 'next/server';
import { apiRequireRoles } from '@/lib/admin/guards';
import { getCatalogDataClient } from '@/lib/admin/catalog-access';
import { loadAdminProgramCatalog } from '@/lib/admin/program-catalog';
import { catalogCsv, catalogPdf, catalogXlsx } from '@/lib/admin/catalog-downloads';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { withApiAudit } from '@/lib/audit/withApiAudit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;
async function _GET(request: Request) {
  const rateLimited = await applyRateLimit(request, 'api');
  if (rateLimited) return rateLimited;
  const auth = await apiRequireRoles(request, ['admin', 'staff']);
  if (auth.error) return auth.error;
  const format = new URL(request.url).searchParams.get('format') || 'json';
  if (!['json', 'csv', 'xlsx', 'pdf'].includes(format))
    return NextResponse.json({ error: 'Unsupported catalog format' }, { status: 400 });
  let programs;
  try {
    programs = await loadAdminProgramCatalog(await getCatalogDataClient(auth));
  } catch {
    return NextResponse.json({ error: 'Catalog data unavailable' }, { status: 503 });
  }
  const headers = { 'Cache-Control': 'private, no-store' };
  if (format === 'csv')
    return new NextResponse(catalogCsv(programs), {
      headers: {
        ...headers,
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': 'attachment; filename="catalog-export.csv"',
      },
    });
  if (format === 'xlsx')
    return new NextResponse(Buffer.from(await catalogXlsx(programs)), {
      headers: {
        ...headers,
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': 'attachment; filename="catalog-export.xlsx"',
      },
    });
  if (format === 'pdf')
    return new NextResponse(Buffer.from(await catalogPdf(programs)), {
      headers: {
        ...headers,
        'Content-Type': 'application/pdf',
        'Content-Disposition': 'attachment; filename="catalog-export.pdf"',
      },
    });
  return NextResponse.json(
    { programs, exportedAt: new Date().toISOString(), count: programs.length },
    { headers },
  );
}
export const GET = withApiAudit('/api/admin/catalog/export', _GET);
export const POST = withApiAudit('/api/admin/catalog/export', _GET);
