import { NextRequest, NextResponse } from 'next/server';

import { apiRequireRoles } from '@/lib/admin/guards';
import { getCatalogDataClient } from '@/lib/admin/catalog-access';
import { loadAdminProgramCatalog } from '@/lib/admin/program-catalog';
import { catalogPdf, catalogHtml } from '@/lib/admin/catalog-downloads';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { withApiAudit } from '@/lib/audit/withApiAudit';

async function _GET(request: NextRequest) {
  const rateLimited = await applyRateLimit(request, 'api');
  if (rateLimited) return rateLimited;
  const auth = await apiRequireRoles(request, ['admin', 'staff']);
  if (auth.error) return auth.error;
  const { searchParams } = new URL(request.url);
  const format = searchParams.get('format') || 'html';

  if (!['html', 'pdf'].includes(format))
    return NextResponse.json({ error: 'Unsupported catalog format' }, { status: 400 });
  let programs;
  try {
    programs = await loadAdminProgramCatalog(await getCatalogDataClient(auth));
  } catch {
    return NextResponse.json({ error: 'Catalog data unavailable' }, { status: 503 });
  }
  if (format === 'pdf') {
    return new NextResponse(Buffer.from(await catalogPdf(programs)), {
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': 'attachment; filename="elevate-program-catalog.pdf"',
        'Cache-Control': 'private, no-store',
      },
    });
  }
  const html = catalogHtml(programs);

  return new NextResponse(html, {
    headers: {
      'Content-Type': 'text/html',
      'Cache-Control': 'private, no-store',
    },
  });
}

export const GET = withApiAudit('/api/admin/catalog/full', _GET);
