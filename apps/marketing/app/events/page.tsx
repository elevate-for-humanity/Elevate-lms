import { Metadata } from 'next';
import Link from 'next/link';
import { Calendar, MapPin, Video } from 'lucide-react';
import { getUpcomingEvents, getPastEvents, formatEventDate } from '@/lib/data/events';
import { RegisterForm } from '@/components/marketing/RegisterForm';

export const metadata: Metadata = {
  title: 'Events & Workshops',
  description: 'Join Elevate for Humanity at upcoming career fairs, workforce events, and industry workshops throughout Indiana.',
};

export const dynamic = 'force-dynamic';

// Shell audit M3 (2026-12-12): hardcoded past events presented as upcoming
// replaced with public.events via lib/data/events; registration writes a
// real event_registrations row.
export default async function EventsPage() {
  const [upcoming, past] = await Promise.all([getUpcomingEvents({ limit: 24 }), getPastEvents({ limit: 6 })]);
  return (
    <div className="min-h-screen bg-white">
      <div className="bg-brand-blue-700 text-white py-14">
        <div className="max-w-6xl mx-auto px-4 text-center">
          <Calendar className="w-12 h-12 mx-auto mb-4 opacity-80" />
          <h1 className="text-4xl font-bold mb-3">Events &amp; Workshops</h1>
          <p className="text-lg text-white">Career fairs, workshops, and community events — register free.</p>
        </div>
      </div>
      <div className="max-w-6xl mx-auto px-4 py-12">
        {upcoming.length === 0 ? (
          <div className="mx-auto max-w-2xl rounded-xl border border-slate-200 bg-slate-50 p-10 text-center">
            <h2 className="text-xl font-bold text-slate-900 mb-2">No events are scheduled right now</h2>
            <p className="text-slate-600 mb-6">
              New career fairs and workshops are posted here as soon as dates are confirmed. Want to talk with
              our team in the meantime?
            </p>
            <Link href="/schedule/meeting" className="inline-flex rounded-lg bg-brand-blue-600 px-6 py-3 font-semibold text-white hover:bg-brand-blue-700">
              Schedule a meeting
            </Link>
          </div>
        ) : (
          <div className="grid gap-6 md:grid-cols-2">
            {upcoming.map((event) => (
              <article key={event.id} className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
                <p className="text-xs font-semibold uppercase tracking-wide text-brand-blue-600">{event.event_type}</p>
                <h2 className="mt-1 text-xl font-bold text-slate-900">{event.title}</h2>
                <p className="mt-2 flex items-center gap-2 text-sm text-slate-700">
                  <Calendar className="h-4 w-4" /> {formatEventDate(event.start_date, event.end_date)}
                </p>
                <p className="mt-1 flex items-center gap-2 text-sm text-slate-700">
                  {event.is_virtual ? <Video className="h-4 w-4" /> : <MapPin className="h-4 w-4" />}
                  {event.is_virtual ? 'Virtual event' : event.location || 'Location to be announced'}
                </p>
                {event.description && <p className="mt-3 text-slate-600">{event.description}</p>}
                <div className="mt-5">
                  {event.registration_required === false ? (
                    <p className="text-sm font-medium text-slate-700">No registration needed — just show up.</p>
                  ) : (
                    <RegisterForm endpoint="/api/events/register" idField="eventId" id={event.id} label="Register free" />
                  )}
                </div>
              </article>
            ))}
          </div>
        )}
        {past.length > 0 && (
          <section className="mt-14">
            <h2 className="text-2xl font-bold text-slate-900 mb-5">Recent events</h2>
            <ul className="divide-y divide-slate-200 rounded-xl border border-slate-200">
              {past.map((event) => (
                <li key={event.id} className="flex flex-wrap items-center justify-between gap-2 px-5 py-4">
                  <span className="font-medium text-slate-900">{event.title}</span>
                  <span className="text-sm text-slate-500">{formatEventDate(event.start_date, event.end_date)}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </div>
  );
}
