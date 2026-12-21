import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { logger } from '@/lib/logger';

export async function GET() {
  try {
    const supabase = await createClient();

    const { data, error } = await supabase
      .from('program_holder_applications')
      .select('*')
      .order('created_at', { ascending: false });

    if (error) {
      logger.error('[program-holder/applications] list failed', error);
      return NextResponse.json({ error: 'Unable to load program holder applications.' }, { status: 500 });
    }

    return NextResponse.json(data);
  } catch (err) {
    logger.error('[program-holder/applications] list failed', err instanceof Error ? err : undefined);
    return NextResponse.json({ error: 'Unable to load program holder applications.' }, { status: 500 });
  }
}

function clean(value: unknown, max = 500): string {
  return String(value ?? '').trim().slice(0, max);
}

export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient();
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) {
      return NextResponse.json({ error: 'Send the application as JSON.' }, { status: 400 });
    }

    // Whitelist the writable columns. The previous implementation inserted
    // the raw request body, so a caller could set status/approval fields or
    // trip opaque database errors that were returned verbatim. The public
    // form itself posts to /api/program-holder/apply; this legacy route is
    // kept for compatibility with the same validation standard.
    const application = {
      organization_name: clean(body.organization_name || body.organizationName, 255),
      contact_name: clean(body.contact_name || body.contactName, 255),
      email: clean(body.email, 254).toLowerCase(),
      phone: clean(body.phone, 50) || null,
      data:
        body.data && typeof body.data === 'object' && !Array.isArray(body.data)
          ? (body.data as Record<string, unknown>)
          : {},
      status: 'pending',
    };

    if (!application.organization_name || !application.contact_name || !application.email) {
      return NextResponse.json(
        { error: 'Organization name, contact name, and email are required.' },
        { status: 400 },
      );
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(application.email)) {
      return NextResponse.json({ error: 'Enter a valid email address.' }, { status: 400 });
    }

    const { data, error } = await supabase
      .from('program_holder_applications')
      .insert(application)
      .select()
      .single();

    if (error) {
      logger.error('[program-holder/applications] insert failed', error);
      return NextResponse.json(
        { error: 'We could not save the program holder application. Please try again.' },
        { status: 500 },
      );
    }

    return NextResponse.json(data, { status: 201 });
  } catch (err) {
    logger.error('[program-holder/applications] submit failed', err instanceof Error ? err : undefined);
    return NextResponse.json(
      { error: 'We could not save the program holder application. Please try again.' },
      { status: 500 },
    );
  }
}
