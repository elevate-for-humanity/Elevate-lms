import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { logger } from '@/lib/logger';

export async function GET(request: NextRequest) {
  try {
    const supabase = await createClient();

    const { data, error } = await supabase
      .from('partner_applications')
      .select('*')
      .order('created_at', { ascending: false });

    if (error) {
      logger.error('[partner/applications] list failed', error);
      return NextResponse.json({ error: 'Unable to load partner applications.' }, { status: 500 });
    }

    return NextResponse.json(data);
  } catch (err) {
    logger.error('[partner/applications] list failed', err instanceof Error ? err : undefined);
    return NextResponse.json({ error: 'Unable to load partner applications.' }, { status: 500 });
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
    // trip opaque database errors that were returned verbatim.
    const application = {
      shop_name: clean(body.shop_name, 255),
      dba: clean(body.dba, 255) || null,
      owner_name: clean(body.owner_name, 255),
      contact_email: clean(body.contact_email || body.email, 254).toLowerCase(),
      email: clean(body.email || body.contact_email, 254).toLowerCase() || null,
      phone: clean(body.phone, 50),
      address_line1: clean(body.address_line1 || body.address, 255),
      city: clean(body.city, 120),
      state: clean(body.state, 80) || 'Indiana',
      zip: clean(body.zip, 20),
      programs_requested: Array.isArray(body.programs_requested)
        ? body.programs_requested.map((value) => clean(value, 80)).filter(Boolean).slice(0, 10)
        : null,
      agreed_to_terms: body.agreed_to_terms === true,
      intake:
        body.intake && typeof body.intake === 'object' && !Array.isArray(body.intake)
          ? (body.intake as Record<string, unknown>)
          : {},
      status: 'submitted',
    };

    if (
      !application.shop_name ||
      !application.owner_name ||
      !application.contact_email ||
      !application.phone ||
      !application.address_line1 ||
      !application.city ||
      !application.zip
    ) {
      return NextResponse.json(
        {
          error:
            'Complete the shop name, owner name, contact email, phone, street address, city, and ZIP before submitting.',
        },
        { status: 400 },
      );
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(application.contact_email)) {
      return NextResponse.json({ error: 'Enter a valid contact email address.' }, { status: 400 });
    }

    const { data, error } = await supabase
      .from('partner_applications')
      .insert(application)
      .select()
      .single();

    if (error) {
      logger.error('[partner/applications] insert failed', error);
      return NextResponse.json(
        { error: 'We could not save the partner application. Please try again.' },
        { status: 500 },
      );
    }

    return NextResponse.json(data, { status: 201 });
  } catch (err) {
    logger.error('[partner/applications] submit failed', err instanceof Error ? err : undefined);
    return NextResponse.json(
      { error: 'We could not save the partner application. Please try again.' },
      { status: 500 },
    );
  }
}
