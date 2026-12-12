/**
 * Auth API - Get Current User
 * Returns the currently authenticated user
 */

import { NextRequest, NextResponse } from 'next/server';
import { withErrorHandling, APIErrors } from '@/lib/api';
import { createClient } from '@/lib/supabase/server';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { withApiAudit } from '@/lib/audit/withApiAudit';
import { getVerifiedUser } from '@/lib/auth/resolve-session';

const _GET = withErrorHandling(async (request: NextRequest) => {
  const rateLimited = await applyRateLimit(request, 'api');
  if (rateLimited) return rateLimited;

  const supabase = await createClient();

  // Get current user
  const verifiedSession = await getVerifiedUser(supabase);
  const user = verifiedSession.user;
  const error = verifiedSession.error;

  if (error) {
    throw APIErrors.external('Supabase Auth');
  }

  if (!user) {
    throw APIErrors.unauthorized('Not authenticated');
  }

  return NextResponse.json({
    success: true,
    user: {
      id: user.id,
      email: user.email,
      firstName: user.user_metadata?.first_name,
      lastName: user.user_metadata?.last_name,
      emailConfirmed: user.email_confirmed_at !== null,
      createdAt: user.created_at,
    },
  });
});

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;
export const GET = withApiAudit('/api/auth/me', _GET);
