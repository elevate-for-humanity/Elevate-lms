// pre-auth-registry: exempt - officeAccess verifies identity/MFA and active office membership before the reference is served.
import { NextRequest, NextResponse } from 'next/server';
import { officeAccess, OfficeAccessError } from '@/lib/tax-software/server/office-access';
import {
  DESK_REFERENCE_CORPUS,
  deskReferenceForForm,
  searchDeskReference,
} from '@/lib/tax-software/desk-reference';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
const headers = { 'Cache-Control': 'private, no-store' };

/**
 * Preparer desk reference, inside the office workspace. The corpus is
 * built from public-domain IRS publications and form instructions;
 * every entry links to the official irs.gov source. `?q=` searches,
 * `?form=` returns the entries serving a form on a return in progress,
 * and no parameter browses the full shelf.
 */
export async function GET(req: NextRequest) {
  try {
    await officeAccess();
    const q = req.nextUrl.searchParams.get('q');
    const form = req.nextUrl.searchParams.get('form');
    const results = form ? deskReferenceForForm(form) : searchDeskReference(q ?? '');
    return NextResponse.json(
      { results, total: DESK_REFERENCE_CORPUS.length },
      { headers },
    );
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof OfficeAccessError ? e.code : 'REFERENCE_UNAVAILABLE' },
      { status: e instanceof OfficeAccessError ? e.status : 500, headers },
    );
  }
}
