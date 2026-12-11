import { Metadata } from 'next';
import { Breadcrumbs } from '@/components/ui/Breadcrumbs';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { redirect } from 'next/navigation';
import { logAdminAudit, AdminAction } from '@/lib/admin/audit-log';
import { getVerifiedUser } from '@/lib/auth/resolve-session';

export const dynamic = 'force-dynamic';
export const revalidate = 60;

export const metadata: Metadata = {
  robots: { index: false },
  title: 'Admin Partner Inquiries | Elevate For Humanity',
  description: 'Elevate For Humanity - Career training and workforce development',
};

export default async function PartnerInquiriesAdminPage() {
  const supabase = await createClient();
  const verifiedSession2 = await getVerifiedUser(supabase);
  if (verifiedSession2.status === 'verification_unavailable') {
    throw new Error('AUTH_VERIFICATION_UNAVAILABLE');
  }
  const user = verifiedSession2.user;


  // Guard against null user
  if (!user) redirect('/login');
  const { data: profile } = await supabase
    .from('profiles')
    .select('role')
    .eq('id', user.id)
    .maybeSingle();

  if (!profile || !['admin', 'staff'].includes(profile.role)) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-12">
        <h1 className="text-2xl font-bold">Access denied</h1>
        <p className="mt-2 text-zinc-700">Admin only.</p>
      </div>
    );
  }

  let rows: any[];
  try {
    const { data } = await supabase
      .from('partner_inquiries')
      .select('*')
      .order('submitted_at', { ascending: false });
    rows = data || [];
  } catch {
    rows = [];
  }

  async function updateStatus(formData: FormData) {
    'use server';
    const id = String(formData.get('id'));
    const status = String(formData.get('status'));
    const notes = String(formData.get('internal_notes') || '');

    const adminDb = await requireAdminClient();
    if (adminDb) {
      await adminDb
        .from('partner_inquiries')
        .update({ status, notes, reviewed_at: new Date().toISOString() })
        .eq('id', id);
    }

    const supabase2 = await createClient();
    const verifiedSession = await getVerifiedUser(supabase2);
    if (verifiedSession.status === 'verification_unavailable') {
      throw new Error('AUTH_VERIFICATION_UNAVAILABLE');
    }
    const actor = verifiedSession.user;
    if (actor)

  // Guard against null user
  if (!user) redirect('/login');
      await logAdminAudit({
        action: AdminAction.PARTNER_INQUIRY_REVIEWED,
        actorId: actor.id,
        entityType: 'partner_inquiries',
        entityId: id,
        metadata: { new_status: status },
      });

    redirect('/partner-inquiries');
  }

  return (
    <div className="mx-auto max-w-6xl px-4 py-12">
      {/* Hero Image */}
      <h1 className="text-3xl font-bold text-zinc-900">Partner Inquiries</h1>
      <p className="mt-2 text-zinc-700">Review and change status in one click.</p>

      <div className="mt-8 space-y-4">
        {(rows || []).map((r: any) => (
          <div key={r.id} className="rounded-2xl border border-zinc-200 bg-white p-5 shadow-sm">
            <div className="flex flex-col gap-2 md:flex-row md:items-start md:justify-between">
              <div className="flex-1">
                <div className="text-lg font-bold text-zinc-900">{r.full_name}</div>
                <div className="text-sm text-zinc-700">
                  {r.organization || '—'} • {r.email} • {r.phone || '—'}
                </div>
                <div className="mt-2 text-sm text-zinc-700">
                  <span className="font-semibold">Type:</span> {r.relationship_type}
                </div>
                <div className="mt-2 text-sm text-zinc-700">
                  <span className="font-semibold">Seeking:</span> {r.seeking}
                </div>
                <div className="mt-2 text-sm text-zinc-700 whitespace-pre-wrap">
                  <span className="font-semibold">Value:</span> {r.resources}
                </div>
                <div className="mt-2 text-sm text-zinc-700">
                  <span className="font-semibold">Written Agreement:</span> {r.written_agreement}
                </div>
                {r.additional_info && (
                  <div className="mt-2 text-sm text-zinc-700 whitespace-pre-wrap">
                    <span className="font-semibold">Additional:</span> {r.additional_info}
                  </div>
                )}
                <div className="mt-2 text-xs text-zinc-500">
                  Submitted: {new Date(r.submitted_at).toLocaleString()}
                </div>
                <div className="mt-1 inline-block px-2 py-2 text-xs font-semibold rounded bg-zinc-100 text-zinc-700">
                  Status: {r.status}
                </div>
              </div>

              <form action={updateStatus} className="mt-4 md:mt-0 md:w-[360px] space-y-2">
                <input type="hidden" name="id" value={r.id} />
                <label className="block text-sm font-semibold text-zinc-800">Status</label>
                <select
                  name="status"
                  defaultValue={r.status}
                  className="w-full rounded-xl border border-zinc-300 px-3 py-2 text-sm"
                >
                  <option value="pending">pending</option>
                  <option value="reviewing">reviewing</option>
                  <option value="approved">approved</option>
                  <option value="declined">declined</option>
                </select>

                <label className="block text-sm font-semibold text-zinc-800">Internal notes</label>
                <textarea
                  name="internal_notes"
                  defaultValue={r.notes || ''}
                  rows={3}
                  className="w-full rounded-xl border border-zinc-300 px-3 py-2 text-sm"
                />

                <button
                  type="submit"
                  className="w-full rounded-xl bg-zinc-900 px-4 py-2 text-white font-bold hover:bg-zinc-800 transition"
                >
                  Save
                </button>
              </form>
            </div>
          </div>
        ))}

        {(!rows || rows.length === 0) && (
          <div className="text-center py-12 text-zinc-600">No partner inquiries yet.</div>
        )}
      </div>
    </div>
  );
}
