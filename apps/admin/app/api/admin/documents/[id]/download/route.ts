import { NextRequest, NextResponse } from 'next/server';
import { apiRequireAdmin } from '@/lib/admin/guards';
import { requireAdminClient } from '@/lib/supabase/admin';
import { logger } from '@/lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ALLOWED_BUCKETS = [
  'documents',
  'provider-documents',
  'program-holder-documents',
  'program_holder_documents',
];

/**
 * GET /api/admin/documents/[id]/download
 * Resolves a program_holder_documents record to a short-lived signed URL with
 * a download disposition and redirects to it. Admin-only.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await apiRequireAdmin(request);
  if (auth.error) return auth.error;
  const { id } = await params;

  const db = await requireAdminClient();
  if (!db) return NextResponse.json({ error: 'Service unavailable' }, { status: 503 });

  const { data: doc, error } = await db
    .from('program_holder_documents')
    .select('id, file_url, storage_bucket, document_type, file_name')
    .eq('id', id)
    .maybeSingle();

  if (error) {
    logger.error('[admin-documents/download] lookup failed', undefined, { id, detail: error.message });
    return NextResponse.json({ error: 'Document could not be loaded.' }, { status: 503 });
  }
  if (!doc?.file_url?.trim()) {
    return NextResponse.json({ error: 'Document not found.' }, { status: 404 });
  }

  const bucket = doc.storage_bucket || 'documents';
  const holderVideo =
    bucket === 'videos' &&
    doc.document_type === 'student_video' &&
    /^program-holders\/[a-f0-9-]{36}\/student_video\/[a-f0-9-]{36}\.mp4$/i.test(doc.file_url);
  if (!ALLOWED_BUCKETS.includes(bucket) && !holderVideo) {
    return NextResponse.json({ error: 'Document not found.' }, { status: 404 });
  }

  const fallbackName = doc.file_url.split('/').pop() || 'document';
  const { data, error: signedError } = await db.storage
    .from(bucket)
    .createSignedUrl(doc.file_url, 3600, { download: doc.file_name || fallbackName });

  if (signedError || !data?.signedUrl) {
    logger.error('[admin-documents/download] createSignedUrl failed', undefined, { id, detail: signedError?.message });
    return NextResponse.json({ error: 'Could not generate document link.' }, { status: 500 });
  }

  return NextResponse.redirect(data.signedUrl, {
    status: 307,
    headers: { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' },
  });
}
