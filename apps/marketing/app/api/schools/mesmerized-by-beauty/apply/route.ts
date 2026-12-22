// PUBLIC ROUTE: legacy beauty application intake, now handled centrally.
import { NextResponse } from 'next/server';
import { POST as submitApplication } from '../../../applications/route';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(request: Request) {
  let body;
  try { body = await request.json(); } catch {
    return NextResponse.json({ error: 'Invalid application data' }, { status: 400 });
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return NextResponse.json({ error: 'Invalid application data' }, { status: 400 });
  }
  // Allowlist legacy fields only. Never carry partner ownership or payment claims.
  const payload = {
    firstName: body.firstName, lastName: body.lastName,
    email: body.email, phone: body.phone, city: body.city,
    state: body.state, zip: body.zip, dateOfBirth: body.dateOfBirth,
    program: body.programInterest, fundingType: body.fundingSource,
    supportNeeds: [body.priorExperience, body.notes].filter(v => typeof v === 'string' && v.trim()).join('\n'),
    turnstileToken: body.turnstileToken, website: body.website,
  };
  const headers = new Headers(request.headers);
  headers.delete('content-length');
  headers.set('content-type', 'application/json');
  return submitApplication(new Request(request.url, {
    method: 'POST', headers, body: JSON.stringify(payload),
  }));
}
