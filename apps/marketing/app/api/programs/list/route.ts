/**
 * Programs API - List All Programs
 * Example route showing Supabase integration with error handling
 */

import { NextRequest, NextResponse } from 'next/server';
import { withErrorHandling, APIErrors } from '@/lib/api';
import { createClient } from '@/lib/supabase/server';
import { withApiAudit } from '@/lib/audit/withApiAudit';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { getVerifiedUser } from '@/lib/auth/resolve-session';

const _GET = withErrorHandling(async (request: NextRequest) => {
  const rateLimited = await applyRateLimit(request, 'api');
  if (rateLimited) return rateLimited;
  const supabase = await createClient();

  // Optional: Check authentication
  const verifiedSession = await getVerifiedUser(supabase);
  const user = verifiedSession.user;

  // Query programs table
  const { data: programs, error } = await supabase
    .from('programs')
    .select('*')
    .order('id', { ascending: true });

  if (error) {
    throw APIErrors.database('Failed to fetch programs');
  }

  return NextResponse.json({
    success: true,
    programs: programs || [],
    count: programs?.length || 0,
    authenticated: !!user,
  });
});

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;
export const GET = withApiAudit('/api/programs/list', _GET);
