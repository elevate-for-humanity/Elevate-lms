'use client';

import Link from 'next/link';
import { useActionState } from 'react';
import { destinationActionResult } from './actions';

export function DestinationControls({
  id,
  enabled,
  isDefault,
  extension,
  enableBlocked,
}: {
  id: string;
  enabled: boolean;
  isDefault: boolean;
  extension?: string;
  // True when this paused webrtc route shares its extension with another
  // enabled route: enabling it would violate the
  // one-enabled-destination-per-extension index, so the Enable button is
  // disabled instead of offering an action the database will reject.
  enableBlocked?: boolean;
}) {
  const [state, action, pending] = useActionState(destinationActionResult, {
    ok: false,
    message: '',
  });
  return (
    <form action={action} className="space-y-2">
      <input type="hidden" name="destinationId" value={id} />
      <input type="hidden" name="enabled" value={String(!enabled)} />
      <div className="flex flex-wrap gap-2">
        {isDefault ? (
          <span className="rounded-lg bg-emerald-100 px-3 py-2 font-bold">Default</span>
        ) : (
          <button
            name="command"
            value="default"
            disabled={pending || !enabled}
            className="min-h-11 rounded-lg border px-3 font-bold disabled:opacity-50"
          >
            Make default
          </button>
        )}
        <button
          name="command"
          value="toggle"
          disabled={pending || (!enabled && enableBlocked)}
          title={
            !enabled && enableBlocked
              ? 'Another enabled route already rings this extension.'
              : undefined
          }
          className="min-h-11 rounded-lg border px-3 font-bold disabled:opacity-50"
        >
          {enabled ? 'Pause' : 'Enable'}
        </button>
        {enabled && extension ? (
          <Link
            href="/phone/dial-pad"
            className="min-h-11 rounded-lg border border-indigo-300 px-3 py-2 font-bold text-indigo-700"
          >
            Open dial pad · ext. {extension}
          </Link>
        ) : null}
      </div>
      {pending && <p role="status">Applying phone action…</p>}
      {state.message && (
        <p
          role={state.ok ? 'status' : 'alert'}
          className={state.ok ? 'text-sm text-emerald-800' : 'text-sm text-red-800'}
        >
          {state.message}
        </p>
      )}
    </form>
  );
}
