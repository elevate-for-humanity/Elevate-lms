import 'server-only';
import { NextResponse } from 'next/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { proxyCanonicalRoute } from '@/lib/api/canonical-route-proxy';

const programs = new Set(['barber-apprenticeship', 'cosmetology-apprenticeship', 'esthetician-apprenticeship', 'esthetician', 'nail-technician-apprenticeship']);
const problem = (error: string, status = 400) => NextResponse.json({ error }, { status });
const inactive = ['cancelled','withdrawn','suspended','revoked','refunded','completed','rejected'];

export async function beautyChecklist(request: Request, action: 'orientation' | 'upload' | 'submit') {
  const limited = await applyRateLimit(request, 'api');
  if (limited) return limited;
  const session = await getVerifiedUser(await createClient());
  if (session.status === 'verification_unavailable') return problem('Session verification unavailable.',503);
  if (!session.user) return problem('Sign in to continue.',401);
  const userId = session.user.id;
  const body = action === 'upload' ? null : await request.json().catch(() => null);
  const form = action === 'upload' ? await request.formData().catch(() => null) : null;
  const program = form?.get('program') ?? body?.program;
  if (typeof program !== 'string' || !programs.has(program)) return problem('Invalid program.');
  const db = await requireAdminClient();
  const owner = 'user_id.eq.' + userId + ',and(user_id.is.null,student_id.eq.' + userId + ')';
  const {data: row, error} = await db.from('program_enrollments')
    .select('id,status,program_slug,payment_status,enrollment_state,orientation_completed_at,documents_submitted_at,revoked_at,cancelled_at,suspended_at,refunded_at')
    .or(owner).eq('program_slug', program).order('created_at',{ascending:false}).limit(1).maybeSingle();
  if (error) return problem('Enrollment lookup unavailable.',503);
  if (!row || inactive.includes(row.status) || row.revoked_at || row.cancelled_at || row.suspended_at || row.refunded_at)
    return problem('No eligible enrollment for this program.',409);
  if (program === 'barber-apprenticeship' &&
      !['paid','partial','setup_fee_paid'].includes(row.payment_status) &&
      !['onboarding','enrolled','active','orientation_complete','documents_complete'].includes(row.enrollment_state)) {
    return problem('Please complete payment setup first.',409);
  }
  if (action === 'orientation' && body?.acknowledged !== true) return problem('Confirm the orientation first.');
  if (action !== 'orientation' && !row.orientation_completed_at) return problem('Complete orientation first.',409);
  if (action === 'upload') {
    if (!form || !['government-id','additional'].includes(String(form.get('documentType')))) return problem('Invalid document type.');
    const file = form.get('file');
    if (!(file instanceof File) || !file.size || file.size > 10*1024*1024) return problem('Select a file up to 10 MB.');
    const upload = new FormData();
    upload.set('file',file);
    upload.set('documentType',form.get('documentType') === 'government-id' ? 'government_id' : 'additional');
    upload.set('metadata',JSON.stringify({enrollment_id:row.id}));
    const headers = new Headers(request.headers);
    headers.delete('content-length');
    headers.delete('content-type');
    const upstream = await proxyCanonicalRoute(new Request(request.url,{method:'POST',headers,body:upload}), 'admin', '/api/documents/upload');
    if (!upstream.ok) return upstream;
    const saved = await upstream.json().catch(() => null);
    const doc = saved?.document;
    if (!saved?.success || !doc?.id || doc.enrollment_id !== row.id || doc.user_id !== userId) return problem('Document linkage unconfirmed.',503);
    return NextResponse.json({success:true,document:{id:doc.id}});
  }
  if (action === 'submit') {
    if (typeof body?.documentId !== 'string' || !/^[0-9a-f-]{36}$/i.test(body.documentId)) return problem('Upload an ID first.');
    const doc = await db.from('documents').select('id').eq('user_id',userId).eq('id',body.documentId)
      .eq('enrollment_id',row.id).eq('document_type','government_id').in('status',['approved','pending_review','uploaded']).maybeSingle();
    if (doc.error) return problem('Document check unavailable.',503);
    if (!doc.data?.id) return problem('The ID is not linked to this enrollment.',409);
  }
  const field = action === 'orientation' ? 'orientation_completed_at' : 'documents_submitted_at';
  // Idempotent retries preserve the first confirmed timestamp and never grant access.
  if (!row[field]) {
    const saved = await db.from('program_enrollments').update({[field]:new Date().toISOString()})
      .eq('id',row.id).eq('program_slug',program).or(owner).eq('status',row.status)
      .is('revoked_at',null).is('cancelled_at',null).is('suspended_at',null).is('refunded_at',null)
      .is(field,null).select('id,orientation_completed_at,documents_submitted_at').maybeSingle();
    if (saved.error || !saved.data?.[field]) return problem('Save could not be confirmed. Retry this step.',409);
  }
  return NextResponse.json({success:true,enrollmentId:row.id});
}
