import Link from 'next/link';
export function TheoryWindowNotice({ access }: { access: any }) {
  if (!access) return null;
  return (
    <section
      aria-label="Theory time"
      className="my-5 rounded-2xl border border-teal-300 bg-teal-50 p-5 text-teal-950"
    >
      <h2 className="text-xl font-black">Your theory time</h2>
      <p className="mt-2">
        Weekly target: {Number(access.weeklyTargetMinutes || 0) / 60} hours · Active time recorded
        this week: {(Number(access.weeklyActiveSeconds || 0) / 3600).toFixed(2)} hours.
      </p>
      <p className="mt-2">
        Study at any time, any day — there is no weekly theory limit. Your saved study times are
        reminders only. Theory and OJL hours cannot overlap, so clock out of the shop before
        starting theory.
      </p>
      <Link
        href="/apprentice/theory-schedule"
        className="mt-3 inline-flex rounded-lg bg-teal-950 px-4 py-3 font-bold text-white"
      >
        My theory schedule and timeclock plan
      </Link>
    </section>
  );
}
