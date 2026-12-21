/**
 * Secure tax-document upload rules (2026-12-12).
 *
 * Before this, the only "upload" was a W-2 image sent to OCR with the
 * extracted text kept in sessionStorage — the document itself was never
 * stored, listed, or audited. Tax documents now go to the private
 * `tax-documents` storage bucket (see the workspace migration), with
 * metadata + audit events in tax_return_documents / tax_return_events.
 * Type is verified by magic bytes, not by the client-supplied MIME type.
 */

export const TAX_DOCUMENT_BUCKET = 'tax-documents';
export const TAX_DOCUMENT_MAX_BYTES = 10 * 1024 * 1024; // 10 MB

export const TAX_DOCUMENT_CATEGORIES = [
  'w2',
  '1099',
  'photo_id',
  'prior_year_return',
  'deduction_record',
  'credit_record',
  'business_record',
  'other',
] as const;

export type TaxDocumentCategory = (typeof TAX_DOCUMENT_CATEGORIES)[number];

export const TAX_DOCUMENT_CATEGORY_LABELS: Record<TaxDocumentCategory, string> = {
  w2: 'W-2 wage statement',
  '1099': '1099 form',
  photo_id: 'Photo ID',
  prior_year_return: 'Prior-year return',
  deduction_record: 'Deduction record',
  credit_record: 'Credit record',
  business_record: 'Business income/expense record',
  other: 'Other tax document',
};

export function isTaxDocumentCategory(value: unknown): value is TaxDocumentCategory {
  return (
    typeof value === 'string' &&
    (TAX_DOCUMENT_CATEGORIES as readonly string[]).includes(value)
  );
}

type SniffedType = { mimeType: string; extension: string };

/** Identify PDF/JPEG/PNG/WebP by magic bytes. Anything else is rejected. */
export function sniffTaxDocumentType(bytes: Uint8Array): SniffedType | null {
  const startsWith = (signature: number[], offset = 0) =>
    signature.every((byte, i) => bytes[offset + i] === byte);
  // %PDF-
  if (startsWith([0x25, 0x50, 0x44, 0x46, 0x2d])) {
    return { mimeType: 'application/pdf', extension: 'pdf' };
  }
  // JPEG FF D8 FF
  if (startsWith([0xff, 0xd8, 0xff])) return { mimeType: 'image/jpeg', extension: 'jpg' };
  // PNG 89 50 4E 47 0D 0A 1A 0A
  if (startsWith([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return { mimeType: 'image/png', extension: 'png' };
  }
  // WebP RIFF....WEBP
  if (
    startsWith([0x52, 0x49, 0x46, 0x46]) &&
    startsWith([0x57, 0x45, 0x42, 0x50], 8)
  ) {
    return { mimeType: 'image/webp', extension: 'webp' };
  }
  return null;
}

export function validateTaxDocumentUpload(input: {
  size: number;
  bytes: Uint8Array;
  category: unknown;
}): { category: TaxDocumentCategory; mimeType: string; extension: string } | { error: string } {
  if (!isTaxDocumentCategory(input.category)) {
    return { error: 'Choose a document type.' };
  }
  if (!Number.isFinite(input.size) || input.size <= 0) {
    return { error: 'The uploaded file is empty.' };
  }
  if (input.size > TAX_DOCUMENT_MAX_BYTES) {
    return { error: 'Tax documents must be 10 MB or smaller.' };
  }
  const sniffed = sniffTaxDocumentType(input.bytes);
  if (!sniffed) {
    return { error: 'Upload a PDF, JPEG, PNG, or WebP document.' };
  }
  return { category: input.category, ...sniffed };
}

export function safeTaxDocumentFileName(name: string): string {
  const cleaned = name
    .normalize('NFKD')
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
    .slice(0, 120);
  return cleaned || 'tax-document';
}

/**
 * Storage path is owner-first so bucket RLS can scope every object to
 * auth.uid(): <userId>/<returnId>/<documentId>-<safe name>.<ext>
 */
export function taxDocumentStoragePath(input: {
  userId: string;
  returnId: string;
  documentId: string;
  fileName: string;
  extension: string;
}): string {
  const base =
    safeTaxDocumentFileName(input.fileName)
      .replace(/\.[a-zA-Z0-9]+$/, '')
      .replace(/[-.]+$/, '') || 'tax-document';
  return `${input.userId}/${input.returnId}/${input.documentId}-${base}.${input.extension}`;
}
