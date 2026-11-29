export const SYNTHETIC_APPRENTICE_DOCUMENT = 'qa-synthetic-government-id.png';
const QA_ORIGIN = 'https://isdgjcdabhxxozarmxta.supabase.co';

export function assertIsolatedDocumentTarget({ appUrl, databaseUrl, email, runId }: {
  appUrl: string; databaseUrl?: string; email: string; runId?: string;
}) {
  if (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(appUrl).hostname) ||
      !databaseUrl || new URL(databaseUrl).origin !== QA_ORIGIN ||
      !runId || !/^[0-9]+(?:-[a-z0-9]+)*$/i.test(runId) || !/@qa\.invalid$/i.test(email)) {
    throw new Error('Synthetic apprentice documents require a local app and exact-run isolated QA identity');
  }
}

export async function requireQaApprentice(db: any, email: string, runId: string) {
  // Email ownership must be resolved from Auth, not a user-editable profile.
  const { data, error } = await db.from('profiles').select('id').eq('email', email).maybeSingle();
  if (error || !data?.id) throw new Error('Synthetic apprentice profile lookup failed');
  const { data: auth, error: authError } = await db.auth.admin.getUserById(data.id);
  const user = auth?.user;
  if (authError || !user || user.deleted_at || user.email?.toLowerCase() !== email.toLowerCase() ||
      user.app_metadata?.qa_e2e !== true || user.app_metadata?.role !== 'apprentice' ||
      String(user.app_metadata?.qa_run_id) !== runId) {
    throw new Error('Synthetic apprentice Auth identity does not belong to this QA run');
  }
  return user.id as string;
}

export async function removeQaApprenticeDocument(db: any, { documentId, userId, enrollmentId }: {
  documentId: string; userId: string; enrollmentId: string;
}) {
  const scope = (query: any) => query.eq('id', documentId).eq('user_id', userId)
    .eq('file_name', SYNTHETIC_APPRENTICE_DOCUMENT)
    .contains('metadata', { program_slug: 'barber-apprenticeship', enrollment_id: enrollmentId });
  const { data: doc, error } = await scope(db.from('documents')
    .select('id,user_id,file_name,storage_path,metadata')).maybeSingle();
  if (error) throw new Error('Synthetic document lookup failed');
  if (!doc) return;
  const storagePath = doc.storage_path ?? doc.metadata?.storage_path;
  if (doc.metadata?.storage_bucket !== 'documents' || typeof storagePath !== 'string' ||
      !storagePath.startsWith(`${userId}/apprentice-documents/`) ||
      storagePath.split('/').includes('..') || !storagePath.endsWith(`_${SYNTHETIC_APPRENTICE_DOCUMENT}`)) {
    throw new Error('Synthetic document storage path is outside the QA owner folder');
  }
  const { error: storageError } = await db.storage.from('documents').remove([storagePath]);
  if (storageError) throw new Error('Synthetic document file removal failed');
  const { error: deleteError } = await scope(db.from('documents').delete());
  if (deleteError) throw new Error('Synthetic document removal failed');
  const { data: remaining, error: readbackError } = await scope(db.from('documents').select('id')).maybeSingle();
  if (readbackError || remaining) throw new Error('Synthetic document teardown could not be verified');
}
