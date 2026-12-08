export const IDENTITY_DOCUMENT_ACCEPT = 'image/jpeg,image/png,image/webp';
export const IDENTITY_DOCUMENT_MAX_BYTES = 10 * 1024 * 1024;

export type IdentityDocumentPart = 'front' | 'back' | 'selfie';

export type IdentityDocumentUploadInput = {
  file: File;
  email: string;
  program: string;
  identityPart: IdentityDocumentPart;
  idType?: string;
  idState?: string;
  idExpiration?: string;
};

export type IdentityDocumentUploadResult = {
  ok: true;
  documentId: string;
  linkedApplicationId?: string | null;
};

/**
 * Upload one identity image (ID front, ID back, or selfie) from an
 * application surface before the applicant has an account. The server stages
 * it as an unverified photo_id document keyed by email + program; the
 * returned document id travels with the application submission so capture can
 * link it to the new user.
 */
export async function uploadIdentityDocument({
  file,
  email,
  program,
  identityPart,
  idType,
  idState,
  idExpiration,
}: IdentityDocumentUploadInput): Promise<IdentityDocumentUploadResult> {
  if (!file) throw new Error('An identity document image is required.');
  if (file.size > IDENTITY_DOCUMENT_MAX_BYTES) {
    throw new Error('Identity images must be 10 MB or smaller.');
  }

  const formData = new FormData();
  formData.set('file', file);
  formData.set('email', email.trim().toLowerCase());
  formData.set('program', program);
  formData.set('identityPart', identityPart);
  if (idType) formData.set('idType', idType);
  if (idState) formData.set('idState', idState);
  if (idExpiration) formData.set('idExpiration', idExpiration);

  const response = await fetch('/api/applications/identity-document', {
    method: 'POST',
    body: formData,
    credentials: 'same-origin',
    cache: 'no-store',
  });
  const payload = (await response.json().catch(() => ({}))) as {
    error?: string;
    documentId?: string;
    linkedApplicationId?: string | null;
  };

  if (!response.ok || !payload.documentId) {
    throw new Error(payload.error || 'Identity document could not be uploaded.');
  }

  return {
    ok: true,
    documentId: payload.documentId,
    linkedApplicationId: payload.linkedApplicationId ?? null,
  };
}
