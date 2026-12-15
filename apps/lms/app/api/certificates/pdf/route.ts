import { NextRequest, NextResponse } from 'next/server';
import { generateCertificatePDF } from '@/lib/certificates/generator';
import { createClient } from '@/lib/supabase/server';

import { applyRateLimit } from '@/lib/api/withRateLimit';
import { logger } from '@/lib/logger';
import { withApiAudit } from '@/lib/audit/withApiAudit';
import { getVerifiedUser } from '@/lib/auth/resolve-session';

// Use Node.js runtime
export const runtime = 'nodejs';

async function _GET(req: NextRequest) {
  const rateLimited = await applyRateLimit(req, 'api');
  if (rateLimited) return rateLimited;

  const supabase = await createClient();
  const verifiedSession = await getVerifiedUser(supabase);
  const user = verifiedSession.user;
  if (!user) return new Response('Unauthorized', { status: 401 });
  const { searchParams } = new URL(req.url);
  const serial = searchParams.get('serial');

  if (!serial || !/^[a-z0-9_-]{1,128}$/i.test(serial)) return new Response('Invalid serial', {status:400});
  const {data:cert,error}=await supabase.from('certificates')
    .select('serial,student_name,recipient_name,course_name,course_title,program_name,title,completion_date,issued_date,expires_at,hours_completed')
    .eq('serial',serial).eq('status','active').is('revoked_at',null)
    .or(`user_id.eq.${user.id},and(user_id.is.null,student_id.eq.${user.id})`).maybeSingle();
  if (error) return new Response('Certificate lookup unavailable',{status:503});
  if (!cert || (cert.expires_at && !(Date.parse(cert.expires_at)>Date.now()))) return new Response('Active certificate not found',{status:404});
  const studentName=cert.student_name || cert.recipient_name;
  const courseName=cert.program_name || cert.course_title || cert.course_name || cert.title;
  const completed=cert.completion_date ?? cert.issued_date;
  if (!studentName || !courseName || !completed || !Number.isFinite(Date.parse(completed))) {
    return new Response('Incomplete certificate record',{status:409});
  }
  let pdfBuffer:Blob;
  try {
    pdfBuffer=await generateCertificatePDF({studentName,courseName,certificateNumber:cert.serial,
      completionDate:new Date(completed).toLocaleDateString('en-US',{timeZone:'UTC'}),
      programHours:cert.hours_completed || undefined});
  } catch (error) {
    logger.error('Certificate rendering failed',error);
    return NextResponse.json({error:'PDF generation failed'},{status:500});
  }

  return new Response(pdfBuffer, {
    status: 200,
    headers: {
      'Content-Type': 'application/pdf',
      'Cache-Control':'private, no-store',
      'Content-Disposition': `attachment; filename="certificate-${serial}.pdf"`,
    },
  });
}
export const GET = withApiAudit('/api/certificates/pdf', _GET);
