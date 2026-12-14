import Link from 'next/link';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import {
  describeSchedule,
  resolveStudentInstructor,
} from '@/lib/program-holder/instructor-schedule';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'My Instructor & Class Times', robots: { index: false } };

export default async function MyInstructorPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-8">
        <h1 className="text-2xl font-black text-slate-950">My Instructor &amp; Class Times</h1>
        <p className="mt-3 text-slate-700">Sign in to see your instructor&apos;s weekly schedule.</p>
      </div>
    );
  }

  const db = await requireAdminClient();
  const view = await resolveStudentInstructor(db, user.id).catch(() => null);

  return (
    <div className="mx-auto max-w-3xl px-4 py-8">
      <h1 className="text-2xl font-black text-slate-950">My Instructor &amp; Class Times</h1>
      {!view ? (
        <p className="mt-4 rounded-xl border border-slate-200 bg-white p-4 text-slate-700">
          No instructor is assigned to your enrollment yet. If you believe this is wrong, contact
          Elevate at (463) 240-1404.
        </p>
      ) : (
        <>
          <p className="mt-3 text-lg text-slate-800">
            Your instructor is <strong>{view.instructorName}</strong>. Here is the weekly rhythm
            you can count on:
          </p>
          {view.schedule ? (
            <>
              <dl className="mt-5 space-y-3">
                {describeSchedule(view.schedule).map((line) => (
                  <div
                    key={line.label}
                    className="rounded-xl border border-slate-200 bg-white p-4"
                  >
                    <dt className="text-sm font-black uppercase tracking-wide text-slate-500">
                      {line.label}
                    </dt>
                    <dd className="mt-1 font-bold text-slate-900">{line.value}</dd>
                  </div>
                ))}
              </dl>
              {view.schedule.notes && (
                <p className="mt-4 rounded-xl border border-blue-200 bg-blue-50 p-4 text-blue-950">
                  {view.schedule.notes}
                </p>
              )}
              <p className="mt-5 text-slate-700">
                Your instructor also reviews your lesson and workbook progress every week. If you
                are stuck, reply to their check-in email or bring your question to the Q&amp;A —
                that is what it is for.
              </p>
            </>
          ) : (
            <p className="mt-4 rounded-xl border border-amber-300 bg-amber-50 p-4 text-amber-950">
              {view.instructorName} has not posted weekly class times yet. They will appear here
              as soon as they are posted. In the meantime, you can message your instructor any
              time from{' '}
              <Link href="/lms/messages" className="font-bold underline">
                Messages
              </Link>
              .
            </p>
          )}
        </>
      )}
    </div>
  );
}
