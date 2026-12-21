import { NextRequest,NextResponse } from 'next/server';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { apiRequireAdmin } from '@/lib/admin/guards';
import { runSiteAudit } from '@/lib/audit/site-audit';
import { applyRateLimit } from '@/lib/api/withRateLimit';

export const runtime='nodejs';
export const dynamic='force-dynamic';

export async function GET(request:NextRequest) {
  const auth=await apiRequireAdmin(request);
  if(auth.error) return auth.error;
  const limited=await applyRateLimit(request,'api');
  if(limited) return limited;
  const root=process.cwd();
  if(!['app','apps/admin/app'].some(d=>existsSync(join(root,d,'api/admin/site-audit/route.ts')))) {
    return NextResponse.json({error:'Application source is unavailable in this image.'},{status:503});
  }
  const report=await runSiteAudit(root);
  if(!report.totalFiles) return NextResponse.json({error:'No source files were read'},{status:503});
  return NextResponse.json(report,{headers:{'Cache-Control':'private, no-store'}});
}
