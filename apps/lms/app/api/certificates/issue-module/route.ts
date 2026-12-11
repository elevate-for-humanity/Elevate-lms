import { logger } from '@/lib/logger';
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getErrorContext, normalizeError } from '@/lib/errors/normalize-error';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { withApiAudit } from '@/lib/audit/withApiAudit';
import { getVerifiedUser } from '@/lib/auth/resolve-session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function _POST(request: NextRequest) {
  const rateLimited = await applyRateLimit(request, 'api');
  if (rateLimited) return rateLimited;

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
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const { data: profile } = await supabase
      .from('profiles')
      .select('role, full_name')
      .eq('id', user.id)
      .maybeSingle();

    if (!profile?.role || !['admin', 'super_admin', 'staff', 'instructor'].includes(profile.role)) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const { user_id, module_id, program_id, certificate_name } = await request.json();
    if (!user_id || !module_id) {
      return NextResponse.json({ error: 'user_id and module_id required' }, { status: 400 });
    }

    // Check for existing module certificate
    const { data: existing } = await supabase
      .from('module_certificates')
      .select('id')
      .eq('user_id', user_id)
      .eq('module_id', module_id)
      .maybeSingle();

    if (existing) {
      return NextResponse.json(
        { error: 'Module certificate already issued', certificate_id: existing.id },
        { status: 409 },
      );
    }

    const certNumber = `MOD-${Date.now().toString(36).toUpperCase()}`;

    const { data: studentProfile } = await supabase
      .from('profiles')
      .select('full_name')
      .eq('id', user_id)
      .maybeSingle();

    const { data: cert, error: certError } = await supabase
      .from('module_certificates')
      .insert({
        user_id,
        module_id,
        program_id: program_id || null,
        certificate_number: certNumber,
        certificate_name: certificate_name || 'Module Completion',
        student_name: studentProfile?.full_name || '',
        issued_by: profile.full_name || user.email,
        issued_at: new Date().toISOString(),
      })
      .select('id, certificate_number')
      .maybeSingle();

    if (certError) {
      logger.error('Module certificate issuance failed', certError);
      return NextResponse.json({ error: 'Failed to issue module certificate' }, { status: 500 });
    }

    return NextResponse.json({ success: true, certificate: cert });
  } catch (error) {
    logger.error('Module certificate error', normalizeError(error, 'Module certificate failed'), getErrorContext(error));
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
export const POST = withApiAudit('/api/certificates/issue-module', _POST);
