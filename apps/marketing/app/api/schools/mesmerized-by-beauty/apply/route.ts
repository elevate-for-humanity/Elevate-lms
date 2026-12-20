import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

// Retired partner intake: never forward applicant details to a suspended partner.
export async function POST() {
  return NextResponse.json({ error: 'This application has moved to Elevate admissions. Please apply directly at /apply/student.', applicationUrl: '/apply/student' }, { status: 410, headers: { 'Cache-Control': 'no-store' } });
}
