'use client';

/**
 * Connected accounts panel for the integrations surface.
 *
 * Renders REAL per-user connection state from the registry
 * (GET /api/admin/dev-studio/connections) — never env vars. Connect
 * starts the provider OAuth flow (POST .../connections/[provider]/start
 * → navigate to the returned authorize URL); Disconnect calls
 * DELETE .../connections/[id], which revokes the grant and destroys
 * the stored credential server-side.
 */

import { useCallback, useState } from 'react';
import { CheckCircle2, Link2, Unlink, XCircle } from 'lucide-react';

export interface ConnectedAccountView {
  provider: 'github' | 'supabase';
  displayName: string;
  blurb: string;
  platformConfigured: boolean;
  connection: {
    id: string;
    status: 'connected' | 'revoked' | 'error';
    externalAccountLogin: string | null;
    externalAccountName: string | null;
    scopes: string[];
    connectedAt: string;
    lastUsedAt: string | null;
  } | null;
}

export default function ConnectedAccountsPanel({
  initialProviders,
  notice,
}: {
  initialProviders: ConnectedAccountView[];
  notice?: string | null;
}) {
  const [providers, setProviders] = useState(initialProviders);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const response = await fetch('/api/admin/dev-studio/connections', { cache: 'no-store' });
    if (response.ok) {
      const body = (await response.json()) as { providers: ConnectedAccountView[] };
      setProviders(body.providers);
    }
  }, []);

  const connect = useCallback(async (provider: string) => {
    setBusy(provider);
    setError(null);
    try {
      const response = await fetch(`/api/admin/dev-studio/connections/${provider}/start`, {
        method: 'POST',
      });
      const body = (await response.json().catch(() => ({}))) as {
        authorizeUrl?: string;
        error?: string;
      };
      if (!response.ok || !body.authorizeUrl) {
        setError(body.error ?? 'CONNECTION_START_FAILED');
        setBusy(null);
        return;
      }
      window.location.assign(body.authorizeUrl);
    } catch {
      setError('CONNECTION_START_FAILED');
      setBusy(null);
    }
  }, []);

  const disconnect = useCallback(
    async (connectionId: string) => {
      setBusy(connectionId);
      setError(null);
      try {
        const response = await fetch(`/api/admin/dev-studio/connections/by-id/${connectionId}`, {
          method: 'DELETE',
        });
        if (!response.ok) {
          const body = (await response.json().catch(() => ({}))) as { error?: string };
          setError(body.error ?? 'CONNECTION_DISCONNECT_FAILED');
        }
        await refresh();
      } catch {
        setError('CONNECTION_DISCONNECT_FAILED');
      } finally {
        setBusy(null);
      }
    },
    [refresh],
  );

  return (
    <section className="mb-10">
      <h2 className="text-xl font-bold text-slate-900 mb-1">Your Connected Accounts</h2>
      <p className="text-sm text-slate-600 mb-4">
        Connect your own accounts and the studio agents work through them as you — your
        repositories, your projects. Disconnecting destroys the stored credential.
      </p>
      {notice && (
        <p className="mb-4 rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-700">
          {notice}
        </p>
      )}
      {error && (
        <p className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </p>
      )}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {providers.map((provider) => {
          const connection = provider.connection;
          const isBusy = busy === provider.provider || busy === connection?.id;
          return (
            <div
              key={provider.provider}
              className="bg-white rounded-xl shadow-sm border p-6 flex flex-col"
            >
              <div className="flex items-start justify-between mb-3">
                <h3 className="font-semibold text-lg text-slate-900">{provider.displayName}</h3>
                {connection ? (
                  <span className="inline-flex items-center gap-1 text-xs font-medium px-2.5 py-1 rounded-full bg-brand-green-100 text-brand-green-700">
                    <CheckCircle2 className="w-3.5 h-3.5" /> Connected
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-xs font-medium px-2.5 py-1 rounded-full bg-slate-100 text-slate-500">
                    <XCircle className="w-3.5 h-3.5" /> Not connected
                  </span>
                )}
              </div>
              <p className="text-sm text-slate-600 mb-4 flex-1">{provider.blurb}</p>
              {connection ? (
                <div className="mb-4 text-sm text-slate-700">
                  <p>
                    Account:{' '}
                    <span className="font-medium">
                      {connection.externalAccountLogin ?? connection.externalAccountName ?? '—'}
                    </span>
                  </p>
                  {connection.scopes.length > 0 && (
                    <p className="text-xs text-slate-500 mt-1">
                      Granted: {connection.scopes.join(', ')}
                    </p>
                  )}
                  <p className="text-xs text-slate-500 mt-1">
                    Connected: <time dateTime={connection.connectedAt}>{connection.connectedAt}</time>
                  </p>
                  {connection.lastUsedAt && (
                    <p className="text-xs text-slate-500">
                      Last used by an agent:{' '}
                      <time dateTime={connection.lastUsedAt}>{connection.lastUsedAt}</time>
                    </p>
                  )}
                </div>
              ) : !provider.platformConfigured ? (
                <p className="mb-4 text-sm text-amber-700">
                  The platform OAuth app for {provider.displayName} is not configured yet, so
                  connecting is unavailable.
                </p>
              ) : null}
              <div className="flex gap-2 mt-auto">
                {connection ? (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => disconnect(connection.id)}
                    className="inline-flex items-center gap-1 text-sm font-medium text-red-600 hover:text-red-700 disabled:opacity-50"
                  >
                    <Unlink className="w-4 h-4" /> Disconnect
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={isBusy || !provider.platformConfigured}
                    onClick={() => connect(provider.provider)}
                    className="inline-flex items-center gap-1 text-sm font-medium text-brand-blue-600 hover:text-brand-blue-700 disabled:opacity-50"
                  >
                    <Link2 className="w-4 h-4" /> Connect {provider.displayName}
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
