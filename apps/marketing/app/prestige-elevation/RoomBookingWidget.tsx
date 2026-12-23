'use client';

import { useEffect, useState } from 'react';
import { formatEtTime, formatMoney, todayEt } from './format';

interface RoomWidgetProps {
  roomId: string;
  hourlyRateCents: number | null;
  dailyRateCents: number | null;
}

interface BookedInterval {
  startAt: string;
  endAt: string;
}

const inputClass =
  'w-full rounded-lg border border-slate-300 px-3 py-2 text-slate-900 focus:border-slate-900 focus:outline-none';
const labelClass = 'block text-sm font-semibold text-slate-800';

export default function RoomBookingWidget({ roomId, hourlyRateCents, dailyRateCents }: RoomWidgetProps) {
  const [date, setDate] = useState(todayEt());
  const [startTime, setStartTime] = useState('09:00');
  const [endTime, setEndTime] = useState('10:00');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [booked, setBooked] = useState<BookedInterval[]>([]);
  const [attemptId, setAttemptId] = useState(() => crypto.randomUUID());
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    void fetch(`/api/prestige-elevation/availability?kind=room&roomId=${roomId}&date=${date}`)
      .then(async (response) => {
        const body = await response.json().catch(() => ({}));
        if (!cancelled && response.ok) setBooked(body.booked ?? []);
      })
      .catch(() => {
        if (!cancelled) setBooked([]);
      });
    return () => {
      cancelled = true;
    };
  }, [roomId, date]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setSubmitting(true);
    setError('');
    try {
      const response = await fetch('/api/prestige-elevation/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kind: 'room',
          roomId,
          // Wall-clock times at the hub (America/New_York). The server
          // converts them to instants, so the visitor's own timezone
          // never shifts the booking.
          dateEt: date,
          startTime,
          endTime,
          name,
          email,
          phone,
          checkoutAttemptId: attemptId,
        }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || 'The booking could not be started.');
      if (body.checkoutUrl) {
        window.location.href = body.checkoutUrl;
        return;
      }
      throw new Error('The booking could not be started.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The booking could not be started.');
      setAttemptId(crypto.randomUUID());
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={submit} className="mt-5 border-t border-slate-200 pt-5">
      <div className="grid gap-4 sm:grid-cols-3">
        <div>
          <label className={labelClass} htmlFor={`${roomId}-date`}>
            Date
          </label>
          <input
            id={`${roomId}-date`}
            className={inputClass}
            type="date"
            required
            min={todayEt()}
            value={date}
            onChange={(event) => setDate(event.target.value)}
          />
        </div>
        <div>
          <label className={labelClass} htmlFor={`${roomId}-start`}>
            Start
          </label>
          <input
            id={`${roomId}-start`}
            className={inputClass}
            type="time"
            required
            value={startTime}
            onChange={(event) => setStartTime(event.target.value)}
          />
        </div>
        <div>
          <label className={labelClass} htmlFor={`${roomId}-end`}>
            End
          </label>
          <input
            id={`${roomId}-end`}
            className={inputClass}
            type="time"
            required
            value={endTime}
            onChange={(event) => setEndTime(event.target.value)}
          />
        </div>
      </div>
      {booked.length > 0 && (
        <p className="mt-3 text-sm text-slate-600">
          Already booked that day:{' '}
          {booked.map((interval) => `${formatEtTime(interval.startAt)} – ${formatEtTime(interval.endAt)}`).join(', ')}
        </p>
      )}
      <div className="mt-4 grid gap-4 sm:grid-cols-3">
        <div>
          <label className={labelClass} htmlFor={`${roomId}-name`}>
            Your name
          </label>
          <input
            id={`${roomId}-name`}
            className={inputClass}
            type="text"
            required
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </div>
        <div>
          <label className={labelClass} htmlFor={`${roomId}-email`}>
            Email
          </label>
          <input
            id={`${roomId}-email`}
            className={inputClass}
            type="email"
            required
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
        </div>
        <div>
          <label className={labelClass} htmlFor={`${roomId}-phone`}>
            Phone (optional)
          </label>
          <input
            id={`${roomId}-phone`}
            className={inputClass}
            type="tel"
            value={phone}
            onChange={(event) => setPhone(event.target.value)}
          />
        </div>
      </div>
      <p className="mt-3 text-sm text-slate-600">
        {hourlyRateCents != null && hourlyRateCents > 0 ? `${formatMoney(hourlyRateCents)} per hour` : null}
        {hourlyRateCents != null && hourlyRateCents > 0 && dailyRateCents != null && dailyRateCents > 0
          ? ' · '
          : null}
        {dailyRateCents != null && dailyRateCents > 0 ? `${formatMoney(dailyRateCents)} per day` : null}
        {' — the total is confirmed before you pay.'}
      </p>
      {error && (
        <p role="alert" className="mt-3 text-sm font-semibold text-red-700">
          {error}
        </p>
      )}
      <button
        type="submit"
        disabled={submitting}
        className="mt-4 rounded-xl bg-slate-900 px-5 py-3 font-bold text-white disabled:opacity-60"
      >
        {submitting ? 'Starting checkout…' : 'Book This Room'}
      </button>
    </form>
  );
}
