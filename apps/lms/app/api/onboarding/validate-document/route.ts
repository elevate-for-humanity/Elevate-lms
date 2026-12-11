import { logger } from '@/lib/logger';
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { getErrorContext, normalizeError } from '@/lib/errors/normalize-error';
import { withApiAudit } from '@/lib/audit/withApiAudit';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
export const runtime = 'nodejs';
export const maxDuration = 60;

export const dynamic = 'force-dynamic';

interface ValidationResult {
  valid: boolean;
  // 'approved' is intentionally excluded — all documents require manual admin review.
  status: 'pending_review' | 'rejected';
  checks: { name: string; passed: boolean; detail: string }[];
}

/**
 * Validate an uploaded onboarding document.
 * Runs basic checks (file exists, readable, minimum size/dimensions for images)
 * and OCR-based field extraction for IDs and SSN cards when Tesseract is available.
 */
async function _POST(request: NextRequest) {
  const rateLimited = await applyRateLimit(request, 'api');
  if (rateLimited) return rateLimited;
  try {
    const supabase = await createClient();
    const admin = await requireAdminClient();
    const db = admin || supabase;

    const verifiedSession = await getVerifiedUser(supabase);
    if (verifiedSession.status === 'verification_unavailable') {
      return NextResponse.json(
        {
          error: 'AUTH_PROVIDER_UNAVAILABLE',
          message: 'Authentication verification is temporarily unavailable. Retry shortly.',
        },
        { status: 503, headers: { 'Retry-After': '30' } },
      );
    }
    const user = verifiedSession.user;
    const authError = verifiedSession.error;
    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { documentId, documentType } = await request.json();

    if (!documentId || !documentType) {
      return NextResponse.json({ error: 'Missing documentId or documentType' }, { status: 400 });
    }

    // Fetch the document record
    const { data: doc, error: docError } = await db
      .from('documents')
      .select('*')
      .eq('id', documentId)
      .eq('user_id', user.id)
      .maybeSingle();

    if (docError || !doc) {
      return NextResponse.json({ error: 'Document not found' }, { status: 404 });
    }

    const checks: ValidationResult['checks'] = [];

    // Check 1: File exists in storage
    const { data: fileData, error: fileError } = await db.storage
      .from('documents')
      .download(doc.file_path);

    if (fileError || !fileData) {
      checks.push({
        name: 'File accessible',
        passed: false,
        detail: 'File could not be retrieved from storage',
      });
      return NextResponse.json(buildResult(checks));
    }
    checks.push({ name: 'File accessible', passed: true, detail: 'File retrieved successfully' });

    // Check 2: Minimum file size (reject tiny/corrupt files)
    const buffer = Buffer.from(await fileData.arrayBuffer());
    const fileSizeKB = buffer.length / 1024;

    if (fileSizeKB < 10) {
      checks.push({
        name: 'File size',
        passed: false,
        detail: `File is only ${fileSizeKB.toFixed(1)}KB — too small to be a valid document`,
      });
    } else {
      checks.push({ name: 'File size', passed: true, detail: `${fileSizeKB.toFixed(0)}KB` });
    }

    // Check 3: For images, verify dimensions
    const isImage = doc.mime_type?.startsWith('image/');
    if (isImage) {
      try {
        const dimensions = getImageDimensions(buffer);
        if (dimensions) {
          const { width, height } = dimensions;
          if (width < 300 || height < 200) {
            checks.push({
              name: 'Image quality',
              passed: false,
              detail: `Image is ${width}x${height}px — too small to read. Please upload a clearer photo.`,
            });
          } else {
            checks.push({ name: 'Image quality', passed: true, detail: `${width}x${height}px` });
          }
        }
      } catch {
        // Can't read dimensions — not fatal
        checks.push({ name: 'Image quality', passed: true, detail: 'Could not verify dimensions' });
      }
    }

    // Check 4: OCR validation for ID and SSN card
    if (isImage && documentType === 'government_id') {
      try {
        const { extractTextFromImage } = await import('@/lib/ocr/tesseract-ocr');
        const ocrResult = await extractTextFromImage(buffer);

        if (ocrResult.confidence < 30) {
          checks.push({
            name: 'Document readability',
            passed: false,
            detail: `OCR confidence ${ocrResult.confidence.toFixed(0)}% — image is too blurry or dark. Please retake the photo with better lighting.`,
          });
        } else {
          checks.push({
            name: 'Document readability',
            passed: true,
            detail: `OCR confidence ${ocrResult.confidence.toFixed(0)}%`,
          });
        }

        const text = ocrResult.text.toUpperCase();

        if (documentType === 'government_id') {
          // Look for common ID markers
          const hasName = text.length > 20; // Reasonable amount of text extracted
          const hasIdMarkers = /DRIVER|LICENSE|STATE|IDENTIFICATION|ID|DOB|EXP|ISS|CLASS/.test(
            text,
          );
          const hasDate = /\d{1,2}[/-]\d{1,2}[/-]\d{2,4}/.test(text);

          if (hasIdMarkers || hasDate) {
            checks.push({
              name: 'ID document detected',
              passed: true,
              detail: 'Document appears to be a government-issued ID',
            });
          } else if (hasName) {
            checks.push({
              name: 'ID document detected',
              passed: true,
              detail: 'Text detected but could not confirm ID type — will be reviewed',
            });
          } else {
            checks.push({
              name: 'ID document detected',
              passed: false,
              detail: 'Could not detect ID text. Make sure the entire ID is visible and well-lit.',
            });
          }

          // Check for expiration
          const expMatch = text.match(/EXP[:\s]*(\d{1,2}[/-]\d{1,2}[/-]\d{2,4})/);
          const expirationText = expMatch?.[1];
          if (expirationText) {
            const expDate = parseLooseDate(expirationText);
            if (expDate && expDate < new Date()) {
              checks.push({
                name: 'ID not expired',
                passed: false,
                detail: `ID appears to be expired (${expirationText}). Please upload a current ID.`,
              });
            } else if (expDate) {
              checks.push({
                name: 'ID not expired',
                passed: true,
                detail: `Expires ${expirationText}`,
              });
            }
          }
        }
      } catch (ocrError) {
        // Tesseract not available or failed — non-fatal, route to manual review
        logger.warn(
          '[ValidateDocument] OCR failed, routing to manual review',
          normalizeError(ocrError, 'OCR failed'),
        );
        checks.push({
          name: 'Document readability',
          passed: true,
          detail: 'Automated verification unavailable — document will be manually reviewed',
        });
      }
    }

    // Determine overall result
    const result = buildResult(checks);

    // Update document status in DB — never auto-approve, always route to admin review.
    const failedChecks = checks.filter((c) => !c.passed);
    const newStatus = failedChecks.some(
      (c) => c.name === 'File accessible' || c.name === 'File size',
    )
      ? 'rejected'
      : 'pending_review';

    await db
      .from('documents')
      .update({
        status: newStatus,
        validation_checks: checks,
        updated_at: new Date().toISOString(),
      })
      .eq('id', documentId);

    logger.info('[ValidateDocument] Validation complete', {
      documentId,
      documentType,
      status: newStatus,
      passedChecks: checks.filter((c) => c.passed).length,
      failedChecks: failedChecks.length,
    });

    return NextResponse.json({
      valid: failedChecks.length === 0,
      status: newStatus,
      checks,
    });
  } catch (error) {
    logger.error('[ValidateDocument] Unexpected error', normalizeError(error, 'Document validation failed'), getErrorContext(error));
    return NextResponse.json({ error: 'Validation failed' }, { status: 500 });
  }
}

function buildResult(checks: ValidationResult['checks']): ValidationResult {
  const failedChecks = checks.filter((c) => !c.passed);
  const hasCriticalFailure = failedChecks.some(
    (c) => c.name === 'File accessible' || c.name === 'File size',
  );

  // All documents route to pending_review after validation — never auto-approved.
  // Admin must manually approve via /admin/documents/review.
  return {
    valid: failedChecks.length === 0,
    status: hasCriticalFailure ? 'rejected' : 'pending_review',
    checks,
  };
}

/**
 * Extract image dimensions from a JPEG or PNG buffer without external dependencies.
 */
function getImageDimensions(buffer: Buffer): { width: number; height: number } | null {
  // PNG: bytes 16-23 contain width and height as 4-byte big-endian integers
  if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) {
    const width = buffer.readUInt32BE(16);
    const height = buffer.readUInt32BE(20);
    return { width, height };
  }

  // JPEG: scan for SOF0 marker (0xFF 0xC0) which contains dimensions
  if (buffer[0] === 0xff && buffer[1] === 0xd8) {
    let offset = 2;
    while (offset < buffer.length - 8) {
      if (buffer[offset] !== 0xff) {
        offset++;
        continue;
      }
      const marker = buffer[offset + 1];
      if (marker === undefined) return null;
      // SOF markers: C0-C3, C5-C7, C9-CB, CD-CF
      if (
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf)
      ) {
        const height = buffer.readUInt16BE(offset + 5);
        const width = buffer.readUInt16BE(offset + 7);
        return { width, height };
      }
      const segmentLength = buffer.readUInt16BE(offset + 2);
      offset += 2 + segmentLength;
    }
  }

  return null;
}

/**
 * Parse a date string in common US formats (MM/DD/YYYY, MM-DD-YYYY, etc.)
 */
function parseLooseDate(dateStr: string): Date | null {
  try {
    const cleaned = dateStr.replace(/[/-]/g, '/');
    const parts = cleaned.split('/');
    if (parts.length !== 3) return null;
    const [monthText, dayText, yearText] = parts;
    if (!monthText || !dayText || !yearText) return null;
    const month = parseInt(monthText, 10);
    const day = parseInt(dayText, 10);
    let year = parseInt(yearText, 10);
    if (year < 100) year += 2000;
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    return new Date(year, month - 1, day);
  } catch {
    return null;
  }
}
export const POST = withApiAudit('/api/onboarding/validate-document', _POST);
