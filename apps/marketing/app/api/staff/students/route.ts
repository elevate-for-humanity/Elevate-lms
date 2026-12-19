// Staff add-student (shell audit M2, 2026-12-12).
// The form previously only flipped local state to "Student added
// successfully!" and saved nothing. This creates a real applications row
// (same core payload as the public apply engine), with a duplicate check
// and the acting staff member recorded in metadata.
import { NextResponse } from 'next/server';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { clean, validEmail, requireDb, requireStaff, notifyMailbox } from '@/lib/intake/public-request';
import { PLATFORM_DEFAULTS } from '@/lib/config/platform-config';
import { logger } from '@/lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const FUNDING: Record<string, string> = {
  wioa: 'wioa',
  'wioa-youth': 'wioa_youth',
  'self-pay': 'self_pay',
  employer: 'employer_sponsored',
};

export async function POST(request: Request) {
  const limited = await applyRateLimit(request, 'api');
  if (limited) return limited;

  const { db, response } = await requireDb('Add student');
  if (!db) return response;

  const { user, role, response: staffResponse } = await requireStaff(db);
  if (!user) return staffResponse;

  const body = await request.json().catch(() => null);
  if (!body) return NextResponse.json({ ok: false, error: 'Invalid request.' }, { status: 400 });

  const firstName = clean(body.firstName, 120);
  const lastName = clean(body.lastName, 120);
  const email = clean(body.email, 254).toLowerCase();
  const phone = clean(body.phone, 50);
  const programSlug = clean(body.program, 160);
  const fundingType = FUNDING[clean(body.fundingSource, 40)] ?? null;

  if (!firstName || !lastName || !validEmail(email) || !programSlug) {
    return NextResponse.json(
      { ok: false, error: 'First name, last name, a valid email, and a program are required.' },
      { status: 400 },
    );
  }

  const { data: program } = await db
    .from('programs')
    .select('id, slug, name')
    .or(`slug.eq.${programSlug},id.eq.${/^[0-9a-f-]{36}$/i.test(programSlug) ? programSlug : '00000000-0000-0000-0000-000000000000'}`)
    .maybeSingle();
  if (!program) {
    return NextResponse.json({ ok: false, error: 'That program was not found. Refresh the program list and try again.' }, { status: 422 });
  }

  const { data: existing } = await db
    .from('applications')
    .select('id, reference_number, status')
    .eq('normalized_email', email)
    .eq('program_id', program.id)
    .not('status', 'in', '("rejected","withdrawn","duplicate")')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (existing) {
    return NextResponse.json(
      {
        ok: false,
        error: `An open application already exists for this student in ${program.name || program.slug} (reference ${existing.reference_number ?? existing.id}, status ${existing.status}). Open that record instead of creating a duplicate.`,
        id: existing.id,
        referenceNumber: existing.reference_number,
      },
      { status: 409 },
    );
  }

  const referenceNumber = `EFH-${Date.now().toString(36).toUpperCase()}`;
  const notes = [
    `Reference: ${referenceNumber}`,
    'Created by staff via Add Student.',
    body.startDate ? `Requested start date: ${clean(body.startDate, 40)}` : '',
    body.notes ? `Staff notes: ${clean(body.notes, 2000)}` : '',
  ].filter(Boolean).join('\n');

  const funded = fundingType !== null && fundingType !== 'self_pay';
  const { data: application, error } = await db
    .from('applications')
    .insert({
      first_name: firstName,
      last_name: lastName,
      phone: phone || null,
      email,
      normalized_email: email,
      normalized_phone: phone.replace(/\D/g, ''),
      city: clean(body.city, 120) || 'Not provided',
      state: clean(body.state, 40) || null,
      address: clean(body.address, 300) || null,
      zip: clean(body.zip, 20) || '00000',
      date_of_birth: clean(body.dateOfBirth, 20) || null,
      program_id: program.id,
      program_interest: program.slug,
      program_slug: program.slug,
      support_notes: notes,
      status: funded ? 'pending_admin_review' : 'submitted',
      source: 'staff-add-student',
      contact_preference: 'phone',
      funding_type: fundingType,
      reference_number: referenceNumber,
      type: 'student',
      intake_stage: 'enrollment',
      metadata: {
        created_by_staff_id: user.id,
        created_by_staff_role: role,
        requested_start_date: clean(body.startDate, 40) || null,
        staff_notes: clean(body.notes, 2000) || null,
      },
    })
    .select('id, reference_number, status')
    .single();

  if (error || !application) {
    logger.error('[staff/students] insert failed', { code: error?.code, message: error?.message });
    return NextResponse.json(
      { ok: false, error: `The student record could not be saved, so nothing was created. Please try again or call ${PLATFORM_DEFAULTS.mainPhone}.` },
      { status: 503 },
    );
  }

  await notifyMailbox({
    to: `admissions@${PLATFORM_DEFAULTS.canonicalDomain}`,
    subject: `Student added by staff — ${firstName} ${lastName} (${program.name || program.slug})`,
    replyTo: email,
    lines: [
      ['Student', `${firstName} ${lastName}`],
      ['Email', email],
      ['Phone', phone],
      ['Program', program.name || program.slug],
      ['Funding', fundingType ?? 'not specified'],
      ['Reference', application.reference_number],
      ['Status', application.status],
    ],
  });

  return NextResponse.json(
    { ok: true, id: application.id, referenceNumber: application.reference_number, status: application.status },
    { status: 201 },
  );
}
