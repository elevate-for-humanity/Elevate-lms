import { Metadata } from 'next';
import Link from 'next/link';
import { Calendar, Clock, Play, Video } from 'lucide-react';
import { getWebinars } from '@/lib/marketing/public-content';
import { RegisterForm } from '@/components/marketing/RegisterForm';

export const metadata: Metadata = {
  title: 'Webinars | Elevate for Humanity',
  description: 'Join our free webinars to learn about workforce training, career pathways, and funding options.',
};

export const dynamic = 'force-dynamic';

// Shell audit M3 (2026-12-12): invented weekly webinars with dead Register
// buttons replaced with public.webinars; registration writes a real
// webinar_registrations row and emails confirmation.
export default async function WebinarsPage() {
  const { upcoming, past } = await getWebinars();
  const recordings = past.filter((w) => w.recording_url);
  return (
    <div className="min-h-screen bg-white">
      <div className="bg-brand-blue-700 text-white py-14">
        <div className="max-w-6xl mx-auto px-4 text-center">
          <Video className="w-12 h-12 mx-auto mb-4 opacity-80" />
          <h1 className="text-4xl font-bold mb-3">Free Webinars</h1>
          <p className="text-lg text-white">Workforce training, career pathways, and funding — explained live.</p>
        </div>
      </div>
      <div className="max-w-6xl mx-auto px-4 py-12">
        {upcoming.length === 0 ? (
          <div className="mx-auto max-w-2xl rounded-xl border border-slate-200 bg-slate-50 p-10 text-center">
            <h2 className="text-xl font-bold text-slate-900 mb-2">No webinars are scheduled right now</h2>
            <p className="text-slate-600 mb-6">
              Upcoming sessions are posted here as soon as dates are confirmed. You can also book a one-on-one
              advising session.
            </p>
            <Link href="/advising" className="inline-flex rounded-lg bg-brand-blue-600 px-6 py-3 font-semibold text-white hover:bg-brand-blue-700">
              Request advising
            </Link>
          </div>
        ) : (
          <div className="grid gap-6 md:grid-cols-2">
            {upcoming.map((webinar) => (
              <article key={webinar.id} className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
                <h2 className="text-xl font-bold text-slate-900">{webinar.title}</h2>
                {webinar.host_name && (
                  <p className="mt-1 text-sm text-slate-600">
                    Hosted by {webinar.host_name}{webinar.host_title ? `, ${webinar.host_title}` : ''}
                  </p>
                )}
                <p className="mt-3 flex items-center gap-2 text-sm text-slate-700">
                  <Calendar className="h-4 w-4" />
                  {webinar.scheduled_at
                    ? new Date(webinar.scheduled_at).toLocaleString('en-US', {
                        weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
                      })
                    : 'Date to be announced'}
                </p>
                {webinar.duration_minutes && (
                  <p className="mt-1 flex items-center gap-2 text-sm text-slate-700">
                    <Clock className="h-4 w-4" /> {webinar.duration_minutes} minutes
                  </p>
                )}
                {webinar.description && <p className="mt-3 text-slate-600">{webinar.description}</p>}
                <div className="mt-5">
                  <RegisterForm endpoint="/api/webinars/register" idField="webinarId" id={webinar.id} label="Register free" />
                </div>
              </article>
            ))}
          </div>
        )}
        {recordings.length > 0 && (
          <section className="mt-14">
            <h2 className="text-2xl font-bold text-slate-900 mb-5">Past webinar recordings</h2>
            <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
              {recordings.map((webinar) => (
                <article key={webinar.id} className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
                  <h3 className="font-bold text-slate-900">{webinar.title}</h3>
                  {webinar.scheduled_at && (
                    <p className="mt-1 text-sm text-slate-500">
                      {new Date(webinar.scheduled_at).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })}
                    </p>
                  )}
                  <a href={webinar.recording_url as string} target="_blank" rel="noreferrer"
                    className="mt-4 inline-flex items-center gap-2 rounded-lg border border-slate-300 px-5 py-2.5 font-semibold text-slate-800 hover:bg-slate-50">
                    <Play className="h-4 w-4" /> Watch recording
                  </a>
                </article>
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
