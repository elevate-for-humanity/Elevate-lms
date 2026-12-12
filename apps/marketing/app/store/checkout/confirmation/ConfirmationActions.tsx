'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';

export default function ConfirmationActions({
  orderId,
  token,
  status,
  paypalReturn,
}: {
  orderId: string;
  token: string;
  status: string;
  paypalReturn: boolean;
}) {
  const router = useRouter();
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [reason, setReason] = useState('');
  const captureStarted = useRef(false);

  useEffect(() => {
    if (!paypalReturn || status === 'paid' || captureStarted.current) return;
    captureStarted.current = true;
    setBusy(true);
    setMessage('Confirming your PayPal payment…');
    fetch('/api/store/paypal/capture', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ orderId, token }),
    })
      .then(async (response) => {
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error || 'Payment could not be completed.');
        setMessage('Payment confirmed. Your receipt is on its way by email.');
        router.refresh();
      })
      .catch((error) => setMessage(error instanceof Error ? error.message : 'Payment could not be completed.'))
      .finally(() => setBusy(false));
  }, [orderId, token, status, paypalReturn, router]);

  const requestRefund = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const response = await fetch('/api/store/refund', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ orderId, token, reason }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Refund request could not be recorded.');
      setMessage(data.message || 'Your refund request is recorded.');
      setReason('');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Refund request could not be recorded.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-6 space-y-4">
      {message && (
        <p role="status" className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          {message}
        </p>
      )}
      {['paid', 'shipped', 'delivered', 'paid_review', 'partially_refunded'].includes(status) && (
        <fieldset className="grid gap-3 rounded-2xl border border-slate-200 bg-white p-5">
          <legend className="px-1 font-bold">Request a refund</legend>
          <label className="grid gap-1 text-sm">
            Reason
            <textarea
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              rows={3}
              className="rounded border border-slate-300 px-3 py-2"
              placeholder="Tell us briefly why you are requesting a refund"
            />
          </label>
          <button
            onClick={requestRefund}
            disabled={busy || reason.trim().length < 3}
            className="inline-flex min-h-11 items-center justify-center rounded-lg bg-slate-900 px-4 font-bold text-white disabled:opacity-50"
          >
            {busy ? 'Sending…' : 'Submit refund request'}
          </button>
          <p className="text-xs text-slate-500">
            Approved refunds go back to your original payment method.
          </p>
        </fieldset>
      )}
    </div>
  );
}
