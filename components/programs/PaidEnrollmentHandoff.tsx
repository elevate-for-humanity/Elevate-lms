import { APPROVED_LEARNER_DASHBOARD_URL } from '@/lib/enrollment/paid-admission-response';

export type VerifiedPaymentHandoff = {
  programSlug: string;
  applicationUrl: string;
  dashboardReady: boolean;
  applicationRequired: boolean;
};

export function readVerifiedPaymentHandoff(programSlug: string, result: unknown): VerifiedPaymentHandoff | null {
  if (!result || typeof result !== 'object') return null;
  const state = result as Record<string, unknown>;
  if (state.paid !== true || typeof state.application_url !== 'string' ||
      !state.application_url.startsWith('/apply/student/form?') ||
      state.application_url.includes('\\') || /%2f|%5c/i.test(state.application_url)) return null;
  const dashboardReady = state.dashboard_url === APPROVED_LEARNER_DASHBOARD_URL && state.school_registration === false;
  return {
    programSlug,
    applicationUrl: state.application_url,
    dashboardReady,
    applicationRequired: !dashboardReady || state.application_required !== false,
  };
}

export function PaidEnrollmentHandoff({ payment, onVerify }: {
  payment: VerifiedPaymentHandoff;
  onVerify: () => void;
}) {
  return (
    <section className="mx-auto max-w-3xl rounded-xl border border-green-300 bg-white p-6 sm:p-8" aria-labelledby="paid-enrollment-title">
      <h1 id="paid-enrollment-title" className="text-2xl font-bold text-slate-900">Payment confirmed</h1>
      {payment.dashboardReady ? (
        <>
          <p className="mt-3 text-slate-700">Your self-pay enrollment is active. You can open your student dashboard now. No workforce grant approval is required.</p>
          <a href={APPROVED_LEARNER_DASHBOARD_URL} className="mt-5 inline-flex rounded-xl bg-blue-700 px-5 py-3 font-bold text-white">Open your dashboard</a>
          {payment.applicationRequired && <p className="mt-4 text-slate-700">Please also complete your enrollment application as a follow-up. Orientation, required documents and Host Shop placement still apply when required for training.</p>}
        </>
      ) : (
        <>
          <p className="mt-3 text-slate-700">Your payment has been confirmed, but your dashboard access is not verified active yet. You do not need to pay again.</p>
          <button type="button" onClick={onVerify} className="mt-5 rounded-xl bg-blue-700 px-5 py-3 font-bold text-white">Check dashboard access</button>
        </>
      )}
      {payment.applicationRequired && <div className="mt-4"><a href={payment.applicationUrl} className="font-bold text-blue-800 underline">Complete your enrollment application</a></div>}
    </section>
  );
}
