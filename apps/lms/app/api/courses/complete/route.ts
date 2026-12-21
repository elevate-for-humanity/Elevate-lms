import { sendInternalEmail } from '@/lib/email/send-internal';
import { createClient } from '@/lib/supabase/server';

import { generateShortId } from '@/lib/utils/id-generator';
import { NextRequest, NextResponse } from 'next/server';
import { logger } from '@/lib/logger';
import { toErrorMessage } from '@/lib/safe';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { withApiAudit } from '@/lib/audit/withApiAudit';
export const runtime = 'nodejs';
export const maxDuration = 60;

export const dynamic = 'force-dynamic';

async function _POST(req: NextRequest) {
  try {
    const rateLimited = await applyRateLimit(req, 'api');
    if (rateLimited) return rateLimited;

    // Auth: require authenticated user
    const supabase = await createClient();
    const {
      data: { session },
    } = await supabase.auth.getSession();
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { courseId, userId, enrollmentId, completionData } = await req.json();

    // Verify the authenticated user matches the userId or is admin
    const { data: profile } = await supabase
      .from('profiles')
      .select('role')
      .eq('id', session.user.id)
      .maybeSingle();
    const isAdmin = profile && ['admin', 'super_admin'].includes(profile.role);
    if (session.user.id !== userId && !isAdmin) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    // Update enrollment status
    const { error: updateError } = await supabase
      .from('partner_enrollments')
      .update({
        status: 'completed',
        completion_date: new Date().toISOString(),
        completion_data: completionData,
      })
      .eq('id', enrollmentId);

    if (updateError) throw updateError;

    // Create certificate record
    const certificateNumber = `EFH-${generateShortId()}-${courseId.substring(0, 8)}`;

    const { error: certError } = await supabase.from('module_certificates').insert({
      user_id: userId,
      module_id: courseId,
      certificate_number: certificateNumber,
      certificate_name: completionData.courseName || 'Course Completion',
      issued_by: 'Elevate For Humanity',
      issued_date: new Date().toISOString().split('T')[0],
      is_partner_cert: true,
    });

    if (certError) throw certError;

    const recipient = await supabase.from('profiles').select('email').eq('id',userId).maybeSingle();
    const emailAccepted = !!recipient.data?.email && (await sendInternalEmail({
      to: recipient.data.email, subject: 'Your course completion record',
      text: 'Your course record is available in your Elevate dashboard. Certificate reference ' + certificateNumber,
    })).ok;

    return NextResponse.json({
      success: true,
      emailAccepted,
      certificateNumber,
    });
  } catch (error) {
    logger.error(
      'Course completion error:',
      error instanceof Error ? error : new Error(String(error)),
    );
    return NextResponse.json(
      { error: toErrorMessage(error) || 'Failed to record completion' },
      { status: 500 },
    );
  }
}
export const POST = withApiAudit('/api/courses/complete', _POST);
