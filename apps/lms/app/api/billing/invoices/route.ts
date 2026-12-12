import { NextResponse } from 'next/server';
import { listApprenticeInvoices } from '@/lib/billing/apprentice-invoice-batch';
import { logger } from '@/lib/logger';
import { requireAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';
import { getVerifiedUser } from '@/lib/auth/resolve-session';

export const dynamic = 'force-dynamic';

export async function GET() {
  const headers = { 'Cache-Control': 'private, no-store' };
  try {
    const supabase = await createClient();
    const verifiedSession = await getVerifiedUser(supabase);
    if (verifiedSession.status === 'verification_unavailable') {
      return NextResponse.json(
        {
          error: 'AUTH_PROVIDER_UNAVAILABLE',
          message: 'Authentication verification is temporarily unavailable. Retry shortly.',
        },
        { status: 503, headers: { 'Retry-After': '30' } },
      );
    }
    const user = verifiedSession.user;
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers });

    const db = await requireAdminClient();
    const invoices = await listApprenticeInvoices(db, user.id, 10, user.email_confirmed_at ? user.email ?? null : null);
    return NextResponse.json({ invoices }, { headers });
  } catch (error) {
    logger.error('Could not load account invoices', error);
    return NextResponse.json({ error: 'Could not load invoices' }, { status: 503, headers });
  }
}
