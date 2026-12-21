import { PaymentServices } from '@/components/admin/PaymentServices';
import { Metadata } from 'next';
import Link from 'next/link';
import { requireAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';
import { redirect } from 'next/navigation';
import {
  DollarSign,
  AlertTriangle,
  Clock,
  CheckCircle,
  ArrowLeft,
  ExternalLink,
} from 'lucide-react';
import ApprovePayButton from './ApprovePayButton';
import PreparePayoutButton from './PreparePayoutButton';
import VoidPayoutButton from './VoidPayoutButton';
import { getVerifiedUser } from '@/lib/auth/resolve-session';

export const dynamic = 'force-dynamic';
export const revalidate = 60;
export const metadata: Metadata = {
  robots: { index: false },
  title: 'Payout Queue | Admin',
};

const STATUS_STYLES: Record<string, string> = {
  pending: 'bg-amber-100 text-amber-800',
  due: 'bg-orange-100 text-orange-800',
  overdue: 'bg-red-100 text-red-800',
  paid: 'bg-emerald-100 text-emerald-800',
};

const STATUS_LABELS: Record<string, string> = {
  pending: 'Pending',
  due: 'Due Now',
  overdue: 'Overdue',
  paid: 'Paid',
};

function fmtDate(iso: string | null) {
  if (!iso) return '—';
  return new Date(iso).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

function fmtUsd(n: number) {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(n);
}

export default async function PayoutQueuePage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; holder?: string }>;
}) {
  // Auth guard
  const supabase = await createClient();
  const verifiedSession = await getVerifiedUser(supabase);
  if (verifiedSession.status === 'verification_unavailable') {
    throw new Error('AUTH_VERIFICATION_UNAVAILABLE');
  }
  const user = verifiedSession.user;

  // Guard against null user
  if (!user) redirect('/login');
  const db = await requireAdminClient();
  if (!db) redirect('/dashboard');

  const { data: profile } = await db
    .from('profiles')
    .select('role')
    .eq('id', user.id)
    .maybeSingle();
  if (!profile || !['admin', 'staff'].includes(profile.role)) {
    redirect('/dashboard');
  }

  const params = await searchParams;
  const filterStatus = params.status ?? 'all';
  const preparing = profile.role === 'admin' && filterStatus === 'schedules';

  // Check if QuickBooks is connected
  const { data: qbRows } = await db
    .from('app_settings')
    .select('key,value')
    .in('key', ['QB_ACCESS_TOKEN', 'QB_REALM_ID']);
  const qbSettings = Object.fromEntries((qbRows ?? []).map((row: any) => [row.key, row.value]));
  const qbConnected = !!(
    (qbSettings.QB_ACCESS_TOKEN || process.env.QB_ACCESS_TOKEN) &&
    (qbSettings.QB_REALM_ID || process.env.QB_REALM_ID)
  );

  // Fetch payout queue
  let query = db
    .from('program_enrollments')
    .select(
      `
      id, program_slug, program_holder_id, student_start_date,
      voucher_issued_date, voucher_paid_date,
      payout_due_date, payout_status, payout_amount, payout_paid_date, payout_notes,
      user_id
    `,
    )
    .neq('payout_status', 'voided')
    .order('payout_due_date', { ascending: true, nullsFirst: false });

  if (preparing) {
    query = query.eq('payout_status', 'not_triggered').not('program_holder_id', 'is', null)
      .is('revoked_at', null)
      .in('status', ['active', 'enrolled', 'in_progress', 'confirmed', 'funded', 'completed', 'graduated']);
  } else {
    query = query.neq('payout_status', 'not_triggered');
  }
  if (!preparing && filterStatus !== 'all') {
    query = query.eq('payout_status', filterStatus);
  }

  if (params.holder) query = query.eq('program_holder_id', params.holder);

  const { data: rawRows, error: queueError } = await query;
  if (queueError) throw new Error('Could not load the partner payout queue.');

  // Hydrate profiles (user_id → profiles)
  const payoutUserIds = [...new Set((rawRows ?? []).map((r: any) => r.user_id).filter(Boolean))];
  const { data: payoutProfiles } = payoutUserIds.length
    ? await db.from('profiles').select('id, full_name, email').in('id', payoutUserIds)
    : { data: [] };
  const payoutProfileMap = Object.fromEntries((payoutProfiles ?? []).map((p: any) => [p.id, p]));

  // Hydrate program_holders (program_holder_id → program_holders)
  const holderIds = [
    ...new Set((rawRows ?? []).map((r: any) => r.program_holder_id).filter(Boolean)),
  ];
  const { data: holderRows } = holderIds.length
    ? await db
        .from('program_holders')
        .select('id, user_id, name, organization_name, contact_name, contact_email')
        .in('id', holderIds)
    : { data: [] };
  const holderMap = Object.fromEntries((holderRows ?? []).map((h: any) => [h.id, h]));

  const enrollmentIds = (rawRows ?? []).map((row: any) => row.id);
  const { data: schedules, error: scheduleError } = enrollmentIds.length
    ? await db.from('payout_schedules')
        .select('enrollment_id,program_holder_id,increment_1_cents,increment_2_cents,increment_1_status')
        .in('enrollment_id', enrollmentIds)
    : { data: [], error: null };
  if (scheduleError) throw new Error('Could not load the partner payout schedules.');
  const scheduleMap = new Map((schedules ?? []).map((row: any) => [row.enrollment_id, row]));
  const holderUserIds = (holderRows ?? []).map((holder: any) => holder.user_id).filter(Boolean);
  const { data: payoutAccounts } = holderUserIds.length
    ? await db.from('program_holder_payouts').select('user_id,payout_provider').in('user_id', holderUserIds)
    : { data: [] };
  const providerMap = new Map((payoutAccounts ?? []).map((row: any) => [row.user_id, row.payout_provider]));

  const rows = (rawRows ?? []).map((r: any) => ({
    ...r,
    payment_schedule: scheduleMap.get(r.id) as any,
    payout_provider: providerMap.get(holderMap[r.program_holder_id]?.user_id) as string | undefined,
    profiles: payoutProfileMap[r.user_id] ?? null,
    program_holders: holderMap[r.program_holder_id] ?? null,
  }));

  const now = new Date();

  const queue = rows.filter((row) => !preparing || !row.payment_schedule).map((row) => ({
    ...row,
    payout_status:
      !preparing && row.payout_status !== 'paid' && row.payout_due_date && new Date(row.payout_due_date) < now
        ? 'overdue'
        : row.payout_status,
    days_until_due:
      row.payout_due_date && row.payout_status !== 'paid'
        ? Math.ceil(
            (new Date(row.payout_due_date).getTime() - now.getTime()) / (1000 * 60 * 60 * 24),
          )
        : null,
  }));

  const counts = {
    all: queue.length,
    pending: queue.filter((r) => r.payout_status === 'pending').length,
    due: queue.filter((r) => r.payout_status === 'due').length,
    overdue: queue.filter((r) => r.payout_status === 'overdue').length,
    paid: queue.filter((r) => r.payout_status === 'paid').length,
  };

  const FILTERS = [
    { key: 'all', label: 'All' },
    { key: 'overdue', label: 'Overdue' },
    { key: 'due', label: 'Due Now' },
    { key: 'pending', label: 'Pending' },
    { key: 'paid', label: 'Paid' },
  ];

  return (
    <div className="min-h-screen bg-slate-50">
      <div className="max-w-6xl mx-auto px-4 py-8">
        <PaymentServices />
        {/* QuickBooks connection banner */}
        {!qbConnected && (
          <div className="mb-4 flex items-center justify-between gap-3 px-4 py-3 bg-amber-50 border border-amber-200 rounded-xl text-sm">
            <span className="text-amber-800">
              <strong>QuickBooks not connected</strong> — provider payouts can run, but accounting
              records will remain pending.
            </span>
            <Link
              href="/integrations/quickbooks"
              className="flex-shrink-0 px-3 py-1.5 text-xs font-semibold text-white bg-amber-600 hover:bg-amber-700 rounded-lg transition-colors"
            >
              Connect QuickBooks
            </Link>
          </div>
        )}
        {qbConnected && (
          <div className="mb-4 flex items-center gap-2 px-4 py-2.5 bg-emerald-50 border border-emerald-200 rounded-xl text-xs text-emerald-700">
            <CheckCircle className="w-4 h-4" />
            <span>
              <strong>QuickBooks connected</strong> — provider-confirmed payouts will be recorded
              automatically.
            </span>
          </div>
        )}

        {/* Header */}
        <div className="flex items-center gap-4 mb-6">
          <Link href="/dashboard" className="text-slate-400 hover:text-slate-600">
            <ArrowLeft className="w-5 h-5" />
          </Link>
          <div>
            <h1 className="text-xl font-bold text-slate-900">Partner Payout Queue</h1>
            <p className="text-sm text-slate-500">
              MOU-triggered payouts — 10 business days from voucher receipt
            </p>
          </div>
        </div>

        <Link href="/program-holder-invoices" className="mb-5 inline-flex min-h-11 items-center font-bold text-blue-800 underline">Review submitted partner invoices</Link>
        {profile.role === 'admin' && (
          <div className="mb-5">
            <Link className="font-bold text-blue-800 underline" href={preparing ? '/payout-queue' : '/payout-queue?status=schedules'}>
              {preparing ? 'Return to payout queue' : 'Prepare schedules before a voucher is paid'}
            </Link>
            {preparing && <p>Assigned enrollments without a schedule. Preparing amounts does not approve or send money.</p>}
          </div>
        )}
        {!preparing && <>
        {/* Summary cards */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 mb-6">
          {counts.overdue > 0 && (
            <div className="bg-red-50 border border-red-200 rounded-xl p-4">
              <div className="flex items-center gap-2 mb-1">
                <AlertTriangle className="w-4 h-4 text-red-500" />
                <span className="text-xs font-medium text-red-700">Overdue</span>
              </div>
              <p className="text-2xl font-bold text-red-800">{counts.overdue}</p>
              <p className="text-xs text-red-600">{fmtUsd(queue.filter(r => r.payout_status === 'overdue').reduce((sum, r) => sum + Number(r.payment_schedule?.increment_1_cents || 0) / 100, 0))} owed</p>
            </div>
          )}
          <div className="bg-amber-50 border border-amber-200 rounded-xl p-4">
            <div className="flex items-center gap-2 mb-1">
              <Clock className="w-4 h-4 text-amber-500" />
              <span className="text-xs font-medium text-amber-700">Pending</span>
            </div>
            <p className="text-2xl font-bold text-amber-800">{counts.pending}</p>
            <p className="text-xs text-amber-600">{fmtUsd(queue.filter(r => r.payout_status === 'pending').reduce((sum, r) => sum + Number(r.payment_schedule?.increment_1_cents || 0) / 100, 0))} queued</p>
          </div>
          <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-4">
            <div className="flex items-center gap-2 mb-1">
              <CheckCircle className="w-4 h-4 text-emerald-500" />
              <span className="text-xs font-medium text-emerald-700">Paid</span>
            </div>
            <p className="text-2xl font-bold text-emerald-800">{counts.paid}</p>
            <p className="text-xs text-emerald-600">{fmtUsd(queue.filter(r => r.payout_status === 'paid').reduce((sum, r) => sum + Number(r.payout_amount || 0), 0))} disbursed</p>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <div className="flex items-center gap-2 mb-1">
              <DollarSign className="w-4 h-4 text-slate-400" />
              <span className="text-xs font-medium text-slate-600">Total</span>
            </div>
            <p className="text-2xl font-bold text-slate-900">{counts.all}</p>
            <p className="text-xs text-slate-500">enrollments tracked</p>
          </div>
        </div>

        {/* Filter tabs */}
        <div className="flex gap-2 mb-4 flex-wrap">
          {FILTERS.map((f) => (
            <Link
              key={f.key}
              href={'/payout-queue?status=' + encodeURIComponent(f.key) + (params.holder ? '&holder=' + encodeURIComponent(params.holder) : '')}
              className={`px-3 py-1.5 rounded-lg text-sm font-medium transition-colors ${
                filterStatus === f.key
                  ? 'bg-slate-900 text-white'
                  : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'
              }`}
            >
              {f.label} <span className="opacity-60">({counts[f.key as keyof typeof counts]})</span>
            </Link>
          ))}
        </div>

        </>}
        {/* Table */}
        <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
          {queue.length === 0 ? (
            <div className="py-16 text-center text-slate-400">
              <DollarSign className="w-8 h-8 mx-auto mb-2 opacity-30" />
              <p className="text-sm">No payouts in this category.</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50">
                    <th className="text-left px-4 py-3 text-xs font-semibold text-slate-500 uppercase tracking-wide">
                      Student
                    </th>
                    <th className="text-left px-4 py-3 text-xs font-semibold text-slate-500 uppercase tracking-wide">
                      Partner
                    </th>
                    <th className="text-left px-4 py-3 text-xs font-semibold text-slate-500 uppercase tracking-wide">
                      Program
                    </th>
                    <th className="text-left px-4 py-3 text-xs font-semibold text-slate-500 uppercase tracking-wide">
                      Voucher Paid
                    </th>
                    <th className="text-left px-4 py-3 text-xs font-semibold text-slate-500 uppercase tracking-wide">
                      Payout Due
                    </th>
                    <th className="text-left px-4 py-3 text-xs font-semibold text-slate-500 uppercase tracking-wide">
                      Status
                    </th>
                    <th className="text-left px-4 py-3 text-xs font-semibold text-slate-500 uppercase tracking-wide">
                      Amount
                    </th>
                    <th className="px-4 py-3"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {queue.map((row) => {
                    const profile = Array.isArray(row.profiles) ? row.profiles[0] : row.profiles;
                    const partner = Array.isArray(row.program_holders)
                      ? row.program_holders[0]
                      : row.program_holders;
                    const isUrgent =
                      row.days_until_due !== null &&
                      row.days_until_due <= 2 &&
                      row.payout_status !== 'paid';

                    return (
                      <tr
                        key={row.id}
                        className={`hover:bg-slate-50 ${isUrgent ? 'bg-red-50/30' : ''}`}
                      >
                        <td className="px-4 py-3">
                          <p className="font-medium text-slate-900">{profile?.full_name ?? '—'}</p>
                          <p className="text-xs text-slate-400">{profile?.email ?? '—'}</p>
                        </td>
                        <td className="px-4 py-3">
                          <p className="font-medium text-slate-800">{partner?.organization_name || partner?.name || '—'}</p>
                          <p className="text-xs text-slate-400">{partner?.contact_email ?? '—'}</p>
                        </td>
                        <td className="px-4 py-3">
                          <span className="text-xs bg-slate-100 text-slate-600 px-2 py-0.5 rounded-full">
                            {row.program_slug?.replace(/-/g, ' ') ?? '—'}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-slate-600">
                          {fmtDate(row.voucher_paid_date)}
                        </td>
                        <td className="px-4 py-3">
                          <p
                            className={`font-medium ${row.payout_status === 'overdue' ? 'text-red-600' : 'text-slate-800'}`}
                          >
                            {fmtDate(row.payout_due_date)}
                          </p>
                          {row.days_until_due !== null && row.payout_status !== 'paid' && (
                            <p
                              className={`text-xs ${row.days_until_due < 0 ? 'text-red-500' : row.days_until_due <= 2 ? 'text-orange-500' : 'text-slate-400'}`}
                            >
                              {row.days_until_due < 0
                                ? `${Math.abs(row.days_until_due)}d overdue`
                                : row.days_until_due === 0
                                  ? 'Due today'
                                  : `${row.days_until_due}d remaining`}
                            </p>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold ${STATUS_STYLES[row.payout_status] ?? 'bg-slate-100 text-slate-600'}`}
                          >
                            {preparing ? 'Unscheduled' : STATUS_LABELS[row.payout_status] ?? row.payout_status}
                          </span>
                        </td>
                        <td className="px-4 py-3 font-semibold text-slate-900">
                          {row.payment_schedule?.increment_1_cents ? fmtUsd(row.payment_schedule.increment_1_cents / 100) : 'Schedule required'}
                          {row.payment_schedule?.increment_2_cents > 0 && (
                            <p className="text-xs">Completion {fmtUsd(row.payment_schedule.increment_2_cents / 100)}</p>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-2">
                            {profile.role === 'admin' && row.program_holder_id && !row.payment_schedule && row.payout_status !== 'paid' && (
                              <PreparePayoutButton enrollmentId={row.id} holderId={row.program_holder_id} />
                            )}
                            {!preparing && (row.payout_status !== 'paid' ? (
                              <ApprovePayButton
                                enrollmentId={row.id}
                                amount={Number(row.payment_schedule?.increment_1_cents || 0) / 100}
                                provider={row.payout_provider}
                                holderName={partner?.organization_name || partner?.name}
                                qbConnected={qbConnected}
                              />
                            ) : (
                              <span className="inline-flex items-center gap-1 text-xs text-emerald-600 font-medium">
                                <CheckCircle className="w-3.5 h-3.5" /> Paid
                              </span>
                            ))}
                            {['pending', 'due', 'overdue'].includes(row.payout_status) && (
                              <VoidPayoutButton
                                enrollmentId={row.id}
                                holderName={partner?.organization_name || partner?.name}
                              />
                            )}
                            <Link
                              href={`/students/${row.user_id}`}
                              className="inline-flex items-center gap-1 text-xs text-slate-400 hover:text-slate-700"
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                            </Link>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
