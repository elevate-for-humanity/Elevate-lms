import { getWorkforceFunding } from '@/lib/workforce/funding';

export const dynamic = 'force-dynamic';
export const metadata = {
  title: 'Funding & Vouchers | Workforce Portal',
  robots: { index: false, follow: false },
};

function money(value: unknown): string {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed)
    ? parsed.toLocaleString('en-US', { style: 'currency', currency: 'USD' })
    : '—';
}

export default async function WorkforceFundingPage() {
  const { vouchers, funding, totals, referrals, partner } = await getWorkforceFunding();
  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-8">
      <div>
        <h1 className="text-3xl font-black text-slate-950">Funding &amp; Vouchers</h1>
        <p className="mt-2 max-w-3xl text-slate-700">
          ITA vouchers and enrollment funding records for the participants in your scope — the
          same records Elevate&apos;s admin Funding page reconciles.
          {partner ? (
            <>
              {' '}
              You are viewing as <strong>{partner.name}</strong>; only participants referred by{' '}
              {partner.name} are included.
            </>
          ) : null}
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-4">
        {[
          ['Vouchers in scope', String(totals.count)],
          ['Authorized', money(totals.authorized)],
          ['Paid to date', money(totals.paid)],
          ['Outstanding', money(totals.outstanding)],
        ].map(([label, value]) => (
          <div key={label} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <p className="text-xs font-black uppercase tracking-widest text-slate-500">{label}</p>
            <p className="mt-2 text-2xl font-black text-slate-950">{value}</p>
          </div>
        ))}
      </div>

      {partner ? (
        <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <h2 className="text-lg font-black text-slate-950">Referrals from {partner.name}</h2>
          {referrals.length ? (
            <ul className="mt-3 divide-y divide-slate-100">
              {referrals.map((referral: any) => (
                <li key={referral.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <span className="font-semibold text-slate-900">
                    {referral.participant_name || 'Participant name not recorded'}
                  </span>
                  <span className="text-sm capitalize text-slate-600">
                    {String(referral.status || 'referred').replace(/_/g, ' ')}
                    {referral.created_at
                      ? ` · referred ${new Date(referral.created_at).toLocaleDateString('en-US')}`
                      : ''}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-3 rounded-xl bg-slate-50 p-4 text-sm font-semibold text-slate-700">
              No referrals from {partner.name} have been recorded yet. When a referral is recorded
              in Elevate&apos;s system, the participant and their funding appear here
              automatically.
            </p>
          )}
        </section>
      ) : null}

      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <h2 className="border-b border-slate-100 px-6 py-4 text-lg font-black text-slate-950">
          ITA vouchers
        </h2>
        {vouchers.length ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-100 bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                  <th className="px-6 py-3">Participant</th>
                  <th className="px-6 py-3">Fund stream</th>
                  <th className="px-6 py-3">Service</th>
                  <th className="px-6 py-3">Status</th>
                  <th className="px-6 py-3 text-right">Authorized</th>
                  <th className="px-6 py-3 text-right">Paid</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {vouchers.map((voucher: any) => (
                  <tr key={voucher.id}>
                    <td className="px-6 py-3 font-semibold text-slate-900">
                      {voucher.participant_name || 'Name not recorded'}
                    </td>
                    <td className="px-6 py-3 uppercase text-slate-700">{voucher.fund_stream || '—'}</td>
                    <td className="px-6 py-3 text-slate-700">{voucher.service_name || '—'}</td>
                    <td className="px-6 py-3 capitalize text-slate-700">
                      {String(voucher.status || '').replace(/_/g, ' ') || '—'}
                    </td>
                    <td className="px-6 py-3 text-right font-bold text-slate-900">
                      {money(voucher.total_voucher_amount)}
                    </td>
                    <td className="px-6 py-3 text-right text-slate-700">
                      {money(voucher.payments_to_date)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="px-6 py-5 text-sm font-semibold text-slate-700">
            No vouchers are recorded for the participants in your scope yet.
          </p>
        )}
      </section>

      {funding.length ? (
        <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          <h2 className="border-b border-slate-100 px-6 py-4 text-lg font-black text-slate-950">
            Enrollment funding records
          </h2>
          <ul className="divide-y divide-slate-100">
            {funding.map((record: any) => (
              <li key={record.id} className="flex flex-wrap items-center justify-between gap-3 px-6 py-3 text-sm">
                <span className="font-semibold capitalize text-slate-900">
                  {String(record.funding_source || 'Funding').replace(/_/g, ' ')}
                </span>
                <span className="capitalize text-slate-600">
                  {String(record.status || '').replace(/_/g, ' ')}
                  {record.authorization_date
                    ? ` · authorized ${new Date(record.authorization_date).toLocaleDateString('en-US')}`
                    : ''}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
