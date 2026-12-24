'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';

export function HubSiteProvisionButton({ operatorUserId }: { operatorUserId?: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  function provision() {
    setMessage(null);
    setError(null);
    startTransition(async () => {
      try {
        const response = await fetch('/api/admin/hub-operator/hub-site', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(operatorUserId ? { operatorUserId } : {}),
        });
        const payload = await response.json().catch(() => null);
        if (!response.ok) throw new Error(payload?.error || 'The hub website could not be provisioned.');
        setMessage(
          payload?.publicUrl
            ? `The hub website is published at ${payload.publicUrl}`
            : 'The hub website was provisioned and published.',
        );
        router.refresh();
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : 'The hub website could not be provisioned.');
      }
    });
  }

  return (
    <div className="space-y-2">
      <button
        type="button"
        onClick={provision}
        disabled={pending}
        className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
      >
        {pending ? 'Publishing…' : 'Provision and publish the hub website'}
      </button>
      {message ? <p className="text-sm font-medium text-teal-800">{message}</p> : null}
      {error ? (
        <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm font-medium text-red-800">
          {error}
        </p>
      ) : null}
      <p className="text-xs leading-5 text-slate-500">
        Builds the Prestige Elevation Hub&apos;s own tenant website from the platform&apos;s real hub facts — its
        address, the operator&apos;s contact details, and links to the live room and service booking pages. No rooms,
        services, prices or hours are invented; bookable content comes from the hub operations screens.
      </p>
    </div>
  );
}
