// pre-auth-registry: exempt — insert requires authenticated return owner (requireOwnedTaxReturn) and stamps user_id
import { NextRequest } from 'next/server';
import { randomUUID } from 'node:crypto';
import { taxJson } from '@/lib/tax-software/server/response';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import {
  TAX_DOCUMENT_BUCKET,
  taxDocumentStoragePath,
  validateTaxDocumentUpload,
} from '@/lib/tax-software/documents';
import {
  recordTaxReturnEvent,
  requireOwnedTaxReturn,
} from '@/lib/tax-software/server/return-access';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * Secure tax-document storage. Authenticated owner only; files live in the
 * private tax-documents bucket under <userId>/<returnId>/, type is verified
 * by magic bytes, size is capped, and upload/download/delete are audited in
 * tax_return_events. Downloads use 60-second signed URLs.
 */
export async function GET(req: NextRequest) {
  const returnId = req.nextUrl.searchParams.get('returnId');
  const documentId = req.nextUrl.searchParams.get('documentId');
  const ctx = await requireOwnedTaxReturn(returnId);
  if ('error' in ctx) return ctx.error;
  const { supabase, user, taxReturn } = ctx;

  if (documentId) {
    const { data: document, error } = await supabase
      .from('tax_return_documents')
      .select('id,storage_path,file_name')
      .eq('id', documentId)
      .eq('tax_return_id', taxReturn.id)
      .eq('user_id', user.id)
      .maybeSingle();
    if (error) return taxJson({ error: 'Unable to load document' }, { status: 500 });
    if (!document) return taxJson({ error: 'Document not found' }, { status: 404 });
    const { data: signed, error: signError } = await supabase.storage
      .from(TAX_DOCUMENT_BUCKET)
      .createSignedUrl(document.storage_path, 60, { download: document.file_name });
    if (signError || !signed?.signedUrl) {
      return taxJson({ error: 'Unable to prepare download' }, { status: 500 });
    }
    await recordTaxReturnEvent(supabase, {
      returnId: taxReturn.id,
      userId: user.id,
      eventType: 'document_downloaded',
      detail: { documentId: document.id },
    });
    return taxJson({ downloadUrl: signed.signedUrl, expiresInSeconds: 60 });
  }

  const { data, error } = await supabase
    .from('tax_return_documents')
    .select('id,category,file_name,mime_type,file_size_bytes,created_at')
    .eq('tax_return_id', taxReturn.id)
    .eq('user_id', user.id)
    .order('created_at', { ascending: false });
  if (error) return taxJson({ error: 'Unable to load documents' }, { status: 500 });
  return taxJson({ documents: data ?? [] });
}

export async function POST(req: NextRequest) {
  const limited = await applyRateLimit(req, 'api');
  if (limited) return limited;
  const form = await req.formData().catch(() => null);
  if (!form) return taxJson({ error: 'Upload a document file.' }, { status: 400 });
  const ctx = await requireOwnedTaxReturn(form.get('returnId'));
  if ('error' in ctx) return ctx.error;
  const { supabase, user, taxReturn } = ctx;

  const file = form.get('file');
  if (!(file instanceof File)) {
    return taxJson({ error: 'Choose a PDF or image document to upload.' }, { status: 400 });
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  const validated = validateTaxDocumentUpload({
    size: file.size,
    bytes,
    category: form.get('category'),
  });
  if ('error' in validated) return taxJson({ error: validated.error }, { status: 400 });

  const documentId = randomUUID();
  const storagePath = taxDocumentStoragePath({
    userId: user.id,
    returnId: taxReturn.id,
    documentId,
    fileName: file.name,
    extension: validated.extension,
  });
  const { error: storageError } = await supabase.storage
    .from(TAX_DOCUMENT_BUCKET)
    .upload(storagePath, bytes, { contentType: validated.mimeType, upsert: false });
  if (storageError) {
    console.error('[tax/documents] storage upload failed', { code: storageError.name });
    return taxJson(
      { error: 'Document could not be uploaded. Try again.' },
      { status: 500 },
    );
  }
  const { data: document, error: insertError } = await supabase
    .from('tax_return_documents')
    .insert({
      id: documentId,
      tax_return_id: taxReturn.id,
      user_id: user.id,
      category: validated.category,
      file_name: file.name.slice(0, 200),
      mime_type: validated.mimeType,
      file_size_bytes: file.size,
      storage_bucket: TAX_DOCUMENT_BUCKET,
      storage_path: storagePath,
    })
    .select('id,category,file_name,mime_type,file_size_bytes,created_at')
    .single();
  if (insertError || !document) {
    await supabase.storage.from(TAX_DOCUMENT_BUCKET).remove([storagePath]);
    return taxJson({ error: 'Document could not be recorded.' }, { status: 500 });
  }
  await recordTaxReturnEvent(supabase, {
    returnId: taxReturn.id,
    userId: user.id,
    eventType: 'document_uploaded',
    detail: { documentId, category: validated.category, mimeType: validated.mimeType },
  });
  return taxJson({ success: true, document }, { status: 201 });
}

export async function DELETE(req: NextRequest) {
  const limited = await applyRateLimit(req, 'api');
  if (limited) return limited;
  const body = await req.json().catch(() => null);
  const ctx = await requireOwnedTaxReturn(body?.returnId);
  if ('error' in ctx) return ctx.error;
  const { supabase, user, taxReturn } = ctx;
  if (typeof body?.documentId !== 'string' || !body.documentId) {
    return taxJson({ error: 'documentId is required' }, { status: 400 });
  }
  const { data: document, error } = await supabase
    .from('tax_return_documents')
    .select('id,storage_path')
    .eq('id', body.documentId)
    .eq('tax_return_id', taxReturn.id)
    .eq('user_id', user.id)
    .maybeSingle();
  if (error) return taxJson({ error: 'Unable to load document' }, { status: 500 });
  if (!document) return taxJson({ error: 'Document not found' }, { status: 404 });
  const { error: removeError } = await supabase.storage
    .from(TAX_DOCUMENT_BUCKET)
    .remove([document.storage_path]);
  if (removeError) return taxJson({ error: 'Document could not be deleted.' }, { status: 500 });
  const { error: deleteError } = await supabase
    .from('tax_return_documents')
    .delete()
    .eq('id', document.id)
    .eq('user_id', user.id);
  if (deleteError) return taxJson({ error: 'Document could not be deleted.' }, { status: 500 });
  await recordTaxReturnEvent(supabase, {
    returnId: taxReturn.id,
    userId: user.id,
    eventType: 'document_deleted',
    detail: { documentId: document.id },
  });
  return taxJson({ success: true });
}
