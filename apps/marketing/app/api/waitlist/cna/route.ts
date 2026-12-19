// PUBLIC ROUTE: CNA program waitlist form
import { NextRequest, NextResponse } from 'next/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { safeError, safeInternalError } from '@/lib/api/safe-error';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const rateLimited = await applyRateLimit(req, 'contact');
  if (rateLimited) return rateLimited;

  let body: Record<string, string>;
  try {
    body = await req.json();
  } catch {
    return safeError('Invalid request body', 400);
  }

  const { full_name, email, phone, preferred_start_date, city_state, employed_in_healthcare } =
    body;

  if (!full_name || !email || !phone || !preferred_start_date || !city_state) {
    return safeError('Missing required fields', 400);
  }

  const notes = [
    `Preferred start: ${preferred_start_date}`,
    `Location: ${city_state}`,
    employed_in_healthcare ? `Currently in healthcare: ${employed_in_healthcare}` : null,
  ]
    .filter(Boolean)
    .join(' | ');

  const db = await requireAdminClient();

  // The canonical CNA slug is 'cna' — this route previously wrote
  // 'cna-certification', which made its entries invisible to the general
  // waitlist's position/count queries. It also inserted unconditionally,
  // stacking duplicate rows for the same email.
  const normalizedEmail = email.toLowerCase();
  const { data: existing } = await db
    .from('waitlist')
    .select('id, position')
    .eq('email', normalizedEmail)
    .eq('program_slug', 'cna')
    .eq('status', 'waiting')
    .maybeSingle();

  if (existing) {
    return NextResponse.json(
      {
        success: true,
        existing: true,
        position: existing.position,
        message: `You are already on the CNA waitlist at position #${existing.position}.`,
      },
      { status: 200 },
    );
  }

  const { count } = await db
    .from('waitlist')
    .select('id', { count: 'exact', head: true })
    .eq('program_slug', 'cna')
    .eq('status', 'waiting');
  const position = (count || 0) + 1;

  const { data, error } = await db
    .from('waitlist')
    .insert({
      name: full_name,
      email: normalizedEmail,
      phone,
      program: 'cna',
      program_slug: 'cna',
      status: 'waiting',
      position,
      notes,
    })
    .select('id, position')
    .maybeSingle();

  if (error) return safeInternalError(error, 'Failed to save waitlist entry');

  return NextResponse.json({ success: true, position: data?.position ?? position }, { status: 201 });
}
