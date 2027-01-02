use client';

import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { Suspense } from 'react';

function PayPalFullPaymentReturnContent() {
  const params = useSearchParams();
  const referenceId = params.get('reference') || '';
  const paypalOrderId = params.get('token') || '';
  const requestKey = `${referenceId}:${paypalOrderId}`;
  const lastRequest = useRef('');
  const [message, setMessage] = useState('Confirming your payment…');
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!referenceId || !paypalOrderId || lastRequest.current === requestKey) {
      if (!paypalOrderId) {
        setFailed(true);
        setMessage('Payment was not completed. Return to checkout to try again.');
      }
      return;
    }
    lastRequest.current = requestKey;
    void fetch('/api/checkout/paypal/capture', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ referenceId, paypalOrderId }),
    })
      .then(async (response) => {
        const body = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(body.error || 'Payment could not be confirmed.');
        if (referenceId.startsWith('meri-gold-round:')) {
          try { sessionStorage.removeItem('meri-gold-round-checkout-attempt'); } catch { /* optional browser storage */ }
        }
        setMessage('Payment confirmed. Your purchase is being finalized.');
      })
      .catch((error) => {
        setFailed(true);
        setMessage(error instanceof Error ? error.message : 'Payment could not be confirmed.');
      });
  }, [referenceId, paypalOrderId, requestKey]);

  return (
    <main className="mx-auto flex min-h-[60vh] max-w-xl flex-col items-center justify-center px-6 text-center">
      <h1 className="text-3xl font-black text-slate-950">
        {failed ? 'Payment needs attention' : 'Completing your purchase'}
      </h1>
      <p role="status" className="mt-4 text-base text-slate-700">{message}</p>
      {failed && (
        <a className="mt-6 rounded-xl bg-slate-900 px-5 py-3 font-bold text-white" href="/store/checkout/cancel">
          Return to the store
        </a>
      )}
    </main>
  );
}

export default function PayPalFullPaymentReturnPage() {
  return (
    <Suspense fallback={<main className="p-8 text-center">Confirming your payment…</main>}>
      <PayPalFullPaymentReturnContent />
    </Suspense>
  );
}
