'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { formatEtTime, todayEt } from './format';

interface WidgetProvider {
  id: string;
  displayName: string;
  roleLabel: string | null;
}

interface Slot {
  startAt: string;
  endAt: string;
}

const inputClass =
  'w-full rounded-lg border border-slate-300 px-3 py-2 text-slate-900 focus:border-slate-900 focus:outline-none';
const labelClass = 'block text-sm font-semibold text-slate-800';

export default function ServiceBookingWidget({
  serviceId,
  providers,
}: {
  serviceId: string;
  providers: WidgetProvider[];
}) {
  const router = useRouter();
  const [providerId, setProviderId] = useState(providers[0]?.id ?? '');
  const [date, setDate] = useState(todayEt());
  const [slots, setSlots] = useState<Slot[]>([]);
  const [slotsLoading, setSlotsLoading] = useState(false);
  const [selectedStart, setSelectedStart] = useState('');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [attemptId, setAttemptId] = useState(() => crypto.randomUUID());
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!providerId) return;
    let cancelled = false;
    setSlotsLoading(true);
    setSelectedStart('');
    void fetch(
      `/api/prestige-elevation/availability?kind=service&providerId=${providerId}&serviceId=${serviceId}&date=${date}`,
    )
      .then(async (response) => {
        const body = await response.json().catch(() => ({}));
        if (!cancelled && response.ok) setSlots(body.slots ?? []);
      })
      .catch(() => {
        if (!cancelled) setSlots([]);
      })
      .finally(() => {
        if (!cancelled) setSlotsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [providerId, serviceId, date]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setSubmitting(true);
    setError('');
    try {
      const response = await fetch('/api/prestige-elevation/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kind: 'service',
          serviceId,
          providerId,
          startAt: selectedStart,
          name,
          email,
          phone,
          checkoutAttemptId: attemptId,
        }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || 'The appointment could not be started.');
      if (body.checkoutUrl) {
        window.location.href = body.checkoutUrl;
        return;
      }
      if (body.confirmed && body.bookingId) {
        router.push(`/prestige-elevation/confirmation?booking=${body.bookingId}`);
        return;
      }
      throw new Error('The appointment could not be started.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The appointment could not be started.');
      setAttemptId(crypto.randomUUID());
      setSubmitting(false);
    }
  }

  if (providers.length === 0) {
    return (
      <p className="mt-5 border-t border-slate-200 pt-5 text-slate-700">
        No student or provider is taking bookings for this service yet.
      </p>
    );
  }

  return (
    <form onSubmit={submit} className="mt-5 border-t border-slate-200 pt-5">
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label className={labelClass} htmlFor={`${serviceId}-provider`}>
            Student / provider
          </label>
          <select
            id={`${serviceId}-provider`}
            className={inputClass}
            value={providerId}
            onChange={(event) => setProviderId(event.target.value)}
          >
            {providers.map((provider) => (
              <option key={provider.id} value={provider.id}>
                {provider.displayName}
                {provider.roleLabel ? ` — ${provider.roleLabel}` : ''}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className={labelClass} htmlFor={`${serviceId}-date`}>
            Date
          </label>
          <input
            id={`${serviceId}-date`}
            className={inputClass}
            type="date"
            required
            min={todayEt()}
            value={date}
            onChange={(event) => setDate(event.target.value)}
          />
        </div>
      </div>

      <fieldset className="mt-4">
        <legend className={labelClass}>Available times</legend>
        {slotsLoading ? (
          <p className="mt-2 text-sm text-slate-600">Loading times…</p>
        ) : slots.length === 0 ? (
          <p className="mt-2 text-sm text-slate-600">
            No times are open on this date. Try another date or another provider.
          </p>
        ) : (
          <div className="mt-2 flex flex-wrap gap-2">
            {slots.map((slot) => (
              <button
                key={slot.startAt}
                type="button"
                onClick={() => setSelectedStart(slot.startAt)}
                className={
                  selectedStart === slot.startAt
                    ? 'rounded-lg bg-slate-900 px-3 py-2 text-sm font-bold text-white'
                    : 'rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-800'
                }
              >
                {formatEtTime(slot.startAt)}
              </button>
            ))}
          </div>
        )}
      </fieldset>

      <div className="mt-4 grid gap-4 sm:grid-cols-3">
        <div>
          <label className={labelClass} htmlFor={`${serviceId}-name`}>
            Your name
          </label>
          <input
            id={`${serviceId}-name`}
            className={inputClass}
            type="text"
            required
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </div>
        <div>
          <label className={labelClass} htmlFor={`${serviceId}-email`}>
            Email
          </label>
          <input
            id={`${serviceId}-email`}
            className={inputClass}
            type="email"
            required
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
        </div>
        <div>
          <label className={labelClass} htmlFor={`${serviceId}-phone`}>
            Phone (optional)
          </label>
          <input
            id={`${serviceId}-phone`}
            className={inputClass}
            type="tel"
            value={phone}
            onChange={(event) => setPhone(event.target.value)}
          />
        </div>
      </div>
      {error && (
        <p role="alert" className="mt-3 text-sm font-semibold text-red-700">
          {error}
        </p>
      )}
      <button
        type="submit"
        disabled={submitting || !selectedStart}
        className="mt-4 rounded-xl bg-slate-900 px-5 py-3 font-bold text-white disabled:opacity-60"
      >
        {submitting ? 'Starting checkout…' : 'Book This Appointment'}
      </button>
    </form>
  );
}
