import { NextRequest, NextResponse } from 'next/server';
import { apiRequireAdmin } from '@/lib/admin/guards';
import { requireAdminClient } from '@/lib/supabase/admin';
import { applyRateLimit } from '@/lib/api/withRateLimit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const rateLimited = await applyRateLimit(request, 'api');
  if (rateLimited) return rateLimited;
  const auth = await apiRequireAdmin(request);
  if (auth.error) return auth.error;
  const applicationId = request.nextUrl.searchParams.get('applicationId');
  if (!applicationId) return NextResponse.json({ error: 'applicationId is required' }, { status: 400 });
  const db = await requireAdminClient();
  const { data, error } = await db.from('provider_application_documents')
    .select('id, document_type, label, file_url, uploaded_at, ocr_text')
    .eq('application_id', applicationId)
    .order('uploaded_at', { ascending: false });
  if (error) return NextResponse.json({ error: 'Failed to load documents' }, { status: 500 });
  return NextResponse.json({ documents: data ?? [] });
}
