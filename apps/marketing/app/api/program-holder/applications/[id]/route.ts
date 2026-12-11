import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { publicProgramHolderReviewDisabled } from '@/lib/program-holders/public-review-disabled';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const supabase = await createClient();

    const { data, error } = await supabase
      .from('program_holder_applications')
      .select('*')
      .eq('id', id)
      .single();

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 404 });
    }

    return NextResponse.json(data);
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

// AUTH_EXEMPT: fail-closed tombstone; this route performs no update mutation.
/** Public Marketing application mutation is closed; authenticated Admin owns application changes. */
export async function PATCH() {
  return publicProgramHolderReviewDisabled('update');
}
