import { internalFetch } from '@/lib/api/internal-fetch';
// PUBLIC ROUTE: student application form — no auth required. Unauthenticated prospective
// students submit applications before they have an account. Deliberately NOT
// rate-limited: it is the same application submission surface as
// /api/applications (see the Dec 14 2026 note there).
// Thin alias for /api/applications — used by program-specific apply pages
// (e.g. /programs/cosmetology-apprenticeship/apply) that POST here directly.
// Forwards the body unchanged; /api/applications handles dedup, email, and auto-approve.

import { NextResponse } from 'next/server';
import { PLATFORM_DEFAULTS } from '@/lib/config/platform-config';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  // Forward to canonical applications endpoint
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || PLATFORM_DEFAULTS.siteUrl;
  const res = await internalFetch(`${siteUrl}/api/applications`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

  const data = await res
    .json()
    .catch(() => ({ error: 'Unexpected response from applications service' }));
  return NextResponse.json(data, { status: res.status });
}
