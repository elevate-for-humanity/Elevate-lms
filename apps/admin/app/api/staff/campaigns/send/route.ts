// Using Node.js runtime for email compatibility

import { NextRequest, NextResponse } from 'next/server';
import { parseBody } from '@/lib/api-helpers';
import { createClient } from '@/lib/supabase/server';
import { resend } from '@/lib/resend';
import { hydrateProcessEnv } from '@/lib/secrets';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { logger } from '@/lib/logger';
import { withApiAudit } from '@/lib/audit/withApiAudit';
import { PLATFORM_DEFAULTS } from '@/lib/config/platform-config';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
export const maxDuration = 60;

export const dynamic = 'force-dynamic';

async function _POST(request: NextRequest) {
  try {
    await hydrateProcessEnv();
    const rateLimited = await applyRateLimit(request, 'strict');
    if (rateLimited) return rateLimited;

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

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { data: profile } = await supabase
      .from('profiles')
      .select('role, full_name')
      .eq('id', user.id)
      .maybeSingle();

    // Same role set as the staff portal itself (STAFF_PORTAL_ROLES in
    // lib/staff-portal/access). The previous staff-only check 403'd admins
    // and advisors who can open the campaigns page.
    if (!profile || !['staff', 'admin', 'org_admin', 'advisor'].includes(profile.role)) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const body = await parseBody<Record<string, any>>(request);
    const { subject, html_content, student_ids } = body;

    if (!student_ids || student_ids.length === 0) {
      return NextResponse.json({ error: 'No students selected' }, { status: 400 });
    }

    // Get student details
    const { data: students } = await supabase
      .from('profiles')
      .select('id, email, full_name')
      .in('id', student_ids);

    if (!students || students.length === 0) {
      return NextResponse.json({ error: 'No valid students found' }, { status: 400 });
    }

    let sentCount = 0;

    // Send emails
    for (const student of students) {
      const personalizedContent = html_content
        .replace(/\{\{student_name\}\}/g, student.full_name || 'Student')
        .replace(/\{\{user_name\}\}/g, student.full_name || 'Student')
        .replace(/\{\{organization_name\}\}/g, PLATFORM_DEFAULTS.orgName)
        .replace(/\{\{dashboard_link\}\}/g, 'https://www.elevateforhumanity.org/dashboard')
        .replace(/\{\{support_email\}\}/g, PLATFORM_DEFAULTS.supportEmail)
        .replace(/\{\{support_phone\}\}/g, PLATFORM_DEFAULTS.supportPhone);

      try {
        await resend.emails.send({
          from: `${profile.full_name} <${PLATFORM_DEFAULTS.emailFromAddress}>`,
          to: student.email,
          subject,
          html: personalizedContent,
        });

        sentCount++;
      } catch (error) {
        logger.error('Unhandled error', error instanceof Error ? error : undefined);
      }
    }

    return NextResponse.json({
      success: true,
      sent_count: sentCount,
      total_selected: students.length,
    });
  } catch (error) {
    return NextResponse.json(
      {
        error: 'Internal server error',
      },
      { status: 500 },
    );
  }
}
export const POST = withApiAudit('/api/staff/campaigns/send', _POST);
