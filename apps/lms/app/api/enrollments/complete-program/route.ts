/**
 * PROGRAM COMPLETION ENDPOINT
 *
 * Triggered when a student completes all requirements for a program.
 * Delegates to the authoritative certificate issuance service.
 *
 * This endpoint is for PROGRAM completion (finished training),
 * NOT enrollment completion (finished payment).
 */

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { logger } from '@/lib/logger';
import { issueCertificate } from '@/lib/certificates/issue-certificate';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { withApiAudit } from '@/lib/audit/withApiAudit';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
export const runtime = 'nodejs';
export const maxDuration = 60;

export const dynamic = 'force-dynamic';

interface CompleteProgramRequest {
  enrollment_id: string;
}

async function _POST(req: NextRequest) {
  try {
    const rateLimited = await applyRateLimit(req, 'api');
    if (rateLimited) return rateLimited;

    const supabase = await createClient();

    // Verify authentication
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
    const authError = verifiedSession.error;
    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const body: CompleteProgramRequest = await req.json();
    const { enrollment_id } = body;

    if (!enrollment_id) {
      return NextResponse.json({ error: 'Missing required field: enrollment_id' }, { status: 400 });
    }

    logger.info('Starting program completion', { enrollment_id, user_id: user.id });

    // Get enrollment with program and student details
    const { data: enrollment, error: enrollmentError } = await supabase
      .from('program_enrollments')
      .select(
        `
        id,
        user_id,
        program_id,
        status,
        completed_at,
        certificate_id,
        programs:program_id (
          id,
          name,
          slug,
          duration_hours
        )
      `,
      )
      .eq('id', enrollment_id)
      .maybeSingle();

    if (enrollmentError || !enrollment) {
      logger.error('Enrollment not found', new Error(enrollmentError?.message ?? 'Not found'), { enrollment_id });
      return NextResponse.json({ error: 'Enrollment not found' }, { status: 404 });
    }

    // Verify user owns this enrollment or is admin
    const { data: profile } = await supabase
      .from('profiles')
      .select('role')
      .eq('id', user.id)
      .maybeSingle();

    const isAdmin = profile?.role === 'admin' || profile?.role === 'super_admin';
    if (enrollment.user_id !== user.id && !isAdmin) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    // Get student profile
    const { data: studentProfile } = await supabase
      .from('profiles')
      .select('full_name, first_name, last_name, email')
      .eq('id', enrollment.user_id)
      .maybeSingle();

    if (!studentProfile || !studentProfile.email) {
      return NextResponse.json({ error: 'Student profile not found' }, { status: 404 });
    }

    const studentName =
      studentProfile.full_name ||
      `${studentProfile.first_name || ''} ${studentProfile.last_name || ''}`.trim() ||
      'Student';
    const programs = enrollment.programs as any;
    const programName = programs?.name || 'Program';
    const programHours = programs?.duration_hours || null;

    // Use authoritative certificate issuance service
    // Program-level completions (non-course) don't require proctored exams
    // but still record the completion method for audit trail
    const result = await issueCertificate({
      supabase,
      enrollmentId: enrollment_id,
      studentId: enrollment.user_id,
      programId: enrollment.program_id,
      studentName,
      studentEmail: studentProfile.email,
      programName,
      programHours,
      competencyEvidence: {
        completionVerifiedAt: new Date().toISOString(),
        completionMethod: 'program_enrollment_complete',
      },
    });

    if (!result.success) {
      return NextResponse.json({ error: result.error }, { status: 500 });
    }

    return NextResponse.json({
      success: true,
      already_completed: result.alreadyIssued,
      certificate: result.certificate,
      enrollment: {
        id: enrollment_id,
        status: 'completed',
        completed_at: result.certificate?.completion_date,
      },
    });
  } catch (error) {
    logger.error('Program completion error', error instanceof Error ? error : new Error(String(error)));
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
export const POST = withApiAudit('/api/enrollments/complete-program', _POST);
