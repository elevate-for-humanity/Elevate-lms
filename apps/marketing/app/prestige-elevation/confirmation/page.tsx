'use client';

import { Suspense, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { formatEtDateTime, formatEtTime } from '../format';

interface BookingStatus {
  status: string;
  label?: string;
  startAt?: string;
  endAt?: string;
}

function ConfirmationContent() {
  const params = useSearchParams();
  const reference = params.get('reference') || '';
  const paypalOrderId = params.get('token') || '';
  const bookingId = params.get('booking') || '';
  const captureKey = useRef('');
  const [booking, setBooking] = useState<BookingStatus | null>(null);
  const [message, setMessage] = useState('Confirming your booking…');
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    async function pollStatus(attemptsLeft: number) {
      try {
        const query = reference
          ? `reference=${encodeURIComponent(reference)}`
          : `booking=${encodeURIComponent(bookingId)}`;
        const response = await fetch(`/api/prestige-elevation/status?${query}`);
        const body = (await response.json().catch(() => ({}))) as BookingStatus;
        if (cancelled) return;
        if (response.ok && body.status && body.status !== 'not_found') {
          setBooking(body);
          if (body.status === 'confirmed') {
            setMessage('Your booking is confirmed.');
            return;
          }
          if (body.status === 'payment_failed' || body.status === 'cancelled') {
            setFailed(true);
            setMessage('This booking did not complete. No payment was taken for it.');
            return;
          }
        }
      } catch {
        // Keep polling; a transient failure is not a failed booking.
      }
      if (cancelled) return;
      if (attemptsLeft > 0) {
        timer = setTimeout(() => void pollStatus(attemptsLeft - 1), 2500);
      } else {
        setMessage(
          'Your payment was received and your booking is being finalized. If it does not show as confirmed here shortly, contact our team and mention your booking time.',
        );
      }
    }

    async function run() {
      if (reference && paypalOrderId) {
        const key = `${reference}:${paypalOrderId}`;
        if (captureKey.current !== key) {
          captureKey.current = key;
          try {
            const response = await fetch('/api/checkout/paypal/capture', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ referenceId: reference, paypalOrderId }),
            });
            if (!response.ok) {
              const body = await response.json().catch(() => ({}));
              throw new Error(body.error || 'Payment could not be confirmed.');
            }
          } catch (cause) {
            if (!cancelled) {
              setFailed(true);
              setMessage(cause instanceof Error ? cause.message : 'Payment could not be confirmed.');
            }
            return;
          }
        }
        void pollStatus(24);
        return;
      }
      if (bookingId) {
        void pollStatus(4);
        return;
      }
      setFailed(true);
      setMessage('This confirmation link is incomplete. Return to booking to try again.');
    }

    void run();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [reference, paypalOrderId, bookingId]);

  const confirmed = booking?.status === 'confirmed';

  return (
    <main className="mx-auto flex min-h-[60vh] max-w-xl flex-col items-center justify-center px-6 py-14 text-center">
      <h1 className="text-3xl font-black text-slate-950">
        {failed ? 'Booking needs attention' : confirmed ? 'You are booked' : 'Completing your booking'}
      </h1>
      <p role="status" className="mt-4 text-base text-slate-700">
        {message}
      </p>
      {booking && booking.startAt && (
        <div className="mt-6 border border-slate-200 px-6 py-5 text-left">
          <p className="font-bold text-slate-950">{booking.label}</p>
          <p className="mt-1 text-slate-700">{formatEtDateTime(booking.startAt)}</p>
          {booking.endAt && (
            <p className="text-slate-700">Ends {formatEtTime(booking.endAt)} (Indianapolis time)</p>
          )}
          <p className="mt-1 text-slate-700">Prestige Elevation Hub, 120 East Market Street, Suite 560, Indianapolis, IN 46204</p>
        </div>
      )}
      {failed && (
        <Link
          className="mt-6 rounded-xl bg-slate-900 px-5 py-3 font-bold text-white"
          href="/prestige-elevation"
        >
          Return to Booking
        </Link>
      )}
    </main>
  );
}

export default function HubConfirmationPage() {
  return (
    <Suspense fallback={<main className="p-8 text-center">Confirming your booking…</main>}>
      <ConfirmationContent />
    </Suspense>
  );
}
