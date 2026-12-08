
import { createClient } from '@/lib/supabase/server';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { withApiAudit } from '@/lib/audit/withApiAudit';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
export const runtime = 'nodejs';
export const maxDuration = 60;

export const dynamic = 'force-dynamic';

async function _GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const rateLimited = await applyRateLimit(req, 'api');
  if (rateLimited) return rateLimited;
  const { id } = await params;
  const supabase = await createClient();
  const verifiedSession = await getVerifiedUser(supabase);
  const user = verifiedSession.user;

  if (!user) {
    return new Response('Unauthorized', { status: 401 });
  }

  // Check if user is admin
  const { data: profile } = await supabase
    .from('profiles')
    .select('role')
    .eq('id', user.id)
    .maybeSingle();

  if (!profile || !['admin', 'staff'].includes(profile.role)) {
    return new Response('Forbidden', { status: 403 });
  }

  // Get program holder details
  const { data: ph, error } = await supabase
    .from('program_holders')
    .select(
      `
      id,
      name,
      organization_name,
      contact_name,
      contact_email,
      contact_phone,
      status,
      payout_share,
      mou_signed,
      mou_status,
      mou_holder_name,
      mou_holder_signed_at,
      mou_holder_sig_url,
      mou_final_pdf_url,
      approved_at,
      created_at,
      user_id
    `,
    )
    .eq('id', id)
    .maybeSingle();

  if (error || !ph) {
    return new Response('Program holder not found', { status: 404 });
  }

  return Response.json(ph);
}
export const GET = withApiAudit('/api/admin/program-holders/[id]', _GET);
