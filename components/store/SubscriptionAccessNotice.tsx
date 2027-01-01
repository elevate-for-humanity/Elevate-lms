export function SubscriptionAccessNotice({ reason }: { reason?: string | null }) {
  if (!reason) return null;

  const normalized = reason.toLowerCase();
  const workCredits = normalized === 'work-credits' || normalized === 'work_credits';
  const credits = normalized === 'credits';
  const trialExpired = normalized === 'trial-expired' || normalized === 'trial_expired';
  const pastDue = normalized === 'past_due' || normalized === 'past-due';
  const canceled = normalized === 'canceled' || normalized === 'inactive';
  const verification = normalized.includes('billing-verification');

  const title = workCredits
    ? 'Your Browser work credits are used up'
    : credits
      ? 'Your Invicta credits are used up'
      : trialExpired
    ? 'Your free trial has ended'
    : pastDue
      ? 'Your subscription needs payment attention'
      : canceled
        ? 'Your subscription is no longer active'
        : verification
          ? 'We could not verify your subscription'
          : 'A subscription is required to continue';

  const body = workCredits
    ? 'Buy a work credit pack below to keep using the Browser. Your regular credits and the chatbot are not affected — work credits are the Browser\u2019s own purse.'
    : credits
      ? 'Buy a credit pack below to keep building. Your Browser work credits are a separate purse and are not affected — build credits and work credits never pool.'
      : trialExpired
    ? 'Trial access is now stopped. Choose a paid plan below to continue using this app and keep access to the workspace you created during the trial.'
    : pastDue
      ? 'Access is paused while the subscription is past due. Select a plan or update billing to restore access.'
      : canceled
        ? 'Access is stopped for this app. Choose a paid plan below to reactivate it.'
        : verification
          ? 'Access is temporarily blocked because the billing status could not be verified. Review the plans below or billing details before continuing.'
          : 'Choose a paid plan below to continue using this app.';

  const anchor = workCredits ? '#work-credits' : credits ? '#credits' : '#plans';
  const anchorLabel = workCredits ? 'See work credit packs' : credits ? 'See credit packs' : 'View subscription plans';

  return (
    <section className="border-b border-amber-300 bg-amber-50 px-4 py-5" role="status" aria-live="polite">
      <div className="mx-auto max-w-6xl rounded-2xl border border-amber-300 bg-white p-5 shadow-sm">
        <p className="text-xs font-black uppercase tracking-[0.16em] text-amber-800">{workCredits ? 'Work credits' : credits ? 'Credits' : 'Subscription required'}</p>
        <h2 className="mt-1 text-2xl font-black text-slate-950">{title}</h2>
        <p className="mt-2 max-w-3xl leading-7 text-slate-700">{body}</p>
        <a href={anchor} className="mt-4 inline-flex rounded-xl bg-slate-950 px-5 py-3 font-black text-white hover:bg-slate-800">
          {anchorLabel}
        </a>
      </div>
    </section>
  );
}
