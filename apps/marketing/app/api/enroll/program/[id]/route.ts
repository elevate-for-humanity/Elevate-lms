import { NextRequest, NextResponse } from 'next/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { ENCHANTED_HEARTS } from '@/lib/partners/enchanted-hearts';
import { isWithdrawnProgram } from '@/lib/programs/withdrawn-programs.mjs';

function enrollmentClosed() {
  return NextResponse.json(
    { error: 'This program is not currently accepting enrollments.' },
    { status: 410, headers: { 'Cache-Control': 'no-store' } },
  );
}

export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[a-zA-Z0-9-]{1,100}$/.test(id))
    return NextResponse.json({ error: 'Invalid program.' }, { status: 400 });
  if (isWithdrawnProgram(id)) return enrollmentClosed();
  const db = await requireAdminClient();
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
  const { data, error } = await db
    .from('programs')
    .select(
      'id,name,title,slug,description,duration_weeks,requires_license,is_free,price,total_cost,funding_eligible,category,enrollment_state',
    )
    .eq(uuid ? 'id' : 'slug', id)
    .eq('published', true)
    .eq('is_active', true)
    .maybeSingle();
  if (error)
    return NextResponse.json(
      { error: 'Program details are temporarily unavailable.' },
      { status: 503 },
    );
  if (!data) return NextResponse.json({ error: 'Program not found.' }, { status: 404 });
  if (data.enrollment_state === 'closed' || isWithdrawnProgram(data.slug)) return enrollmentClosed();
  // Canonical catalog rows use title; older rows can still carry name.
  // Keep the public response contract as name without exposing extra fields.
  const { title, enrollment_state: _enrollmentState, ...enrollmentData } = data;
  const schoolProgram = ENCHANTED_HEARTS.programs.find((item) => item.programId === data.id);
  const program = schoolProgram
    ? {
        ...enrollmentData,
        name: schoolProgram.title,
        slug: schoolProgram.publicSlug,
        description: schoolProgram.summary,
        price: schoolProgram.retailPriceCents / 100,
      }
    : { ...enrollmentData, name: data.name || title };
  return NextResponse.json({ program }, { headers: { 'Cache-Control': 'public, max-age=60' } });
}
