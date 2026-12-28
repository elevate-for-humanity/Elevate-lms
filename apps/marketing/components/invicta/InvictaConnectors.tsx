'use client';

import { useCallback, useEffect, useState } from 'react';

/**
 * Invicta hub — Connectors.
 *
 * Invicta runs in the customer's own accounts; connections are how
 * the workspace is provisioned. This tab lists the live registry
 * from the account endpoint and wires connect (OAuth start) and
 * disconnect (two-step inline confirm) per provider.
 */

type Connection = {
  status: string;
  accountLogin: string | null;
  accountName: string | null;
  scopes: string[];
  connectedAt: string | null;
  lastUsedAt: string | null;
} | null;

type ProviderConnection = {
  provider: string;
  displayName: string;
  blurb: string;
  platformConfigured: boolean;
  connection: Connection;
};

type AccountResponse = {
  creditBalance: number | null;
  connections: ProviderConnection[];
};

function formatDate(value: string | null): string {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString();
}

export function InvictaConnectors() {
  const [connections, setConnections] = useState<ProviderConnection[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [connectingProvider, setConnectingProvider] = useState<string | null>(null);
  const [disconnectingProvider, setDisconnectingProvider] = useState<string | null>(null);
  const [confirmingProvider, setConfirmingProvider] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadAccount = useCallback(async () => {
    try {
      const res = await fetch('/api/apps/invicta/account', { cache: 'no-store' });
      if (!res.ok) throw new Error('account');
      const data = (await res.json()) as AccountResponse;
      setConnections(data.connections ?? []);
      setLoadError(null);
    } catch {
      setLoadError('Your connections could not be loaded. Try again in a moment.');
    }
  }, []);

  useEffect(() => {
    void loadAccount();
  }, [loadAccount]);

  async function connectProvider(provider: string) {
    if (connectingProvider) return;
    setConnectingProvider(provider);
    setActionError(null);
    try {
      const res = await fetch(`/api/apps/invicta/connections/${provider}/start`, { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || typeof data?.authorizeUrl !== 'string') {
        setActionError(
          typeof data?.error === 'string'
            ? `Connection could not be started (${data.error}). Please try again.`
            : 'Connection could not be started. Please try again.',
        );
        return;
      }
      window.location.href = data.authorizeUrl;
    } catch {
      setActionError('Connection could not be started. Check your connection and try again.');
    } finally {
      setConnectingProvider(null);
    }
  }

  async function disconnectProvider(provider: string, displayName: string) {
    if (disconnectingProvider) return;
    setDisconnectingProvider(provider);
    setActionError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/apps/invicta/connections/${provider}/disconnect`, { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setActionError(
          typeof data?.error === 'string'
            ? `${displayName} could not be disconnected (${data.error}). Please try again.`
            : `${displayName} could not be disconnected. Please try again.`,
        );
        return;
      }
      setConfirmingProvider(null);
      setNotice(`${displayName} disconnected.`);
      await loadAccount();
    } catch {
      setActionError(`${displayName} could not be disconnected. Check your connection and try again.`);
    } finally {
      setDisconnectingProvider(null);
    }
  }

  return (
    <div>
      <h2 className="text-lg font-semibold text-neutral-900">Connectors</h2>
      <p className="mt-1 text-sm leading-relaxed text-neutral-600">
        Connectors are optional plug-ins — chat, questions and plug-ins all work without them. Connecting GitHub and
        Supabase lets Invicta provision a workspace in your own accounts, so jobs can run against your own repository
        and project. Disconnecting stops new workspace jobs from using that account.
      </p>

      {loadError && (
        <p role="alert" className="mt-4 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
          {loadError}
        </p>
      )}
      {actionError && (
        <p role="alert" className="mt-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">
          {actionError}
        </p>
      )}
      {notice && (
        <p role="status" className="mt-4 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
          {notice}
        </p>
      )}

      {connections === null ? (
        <p className="mt-4 text-sm text-neutral-600">Loading your connections…</p>
      ) : connections.length === 0 ? (
        <p className="mt-4 text-sm text-neutral-600">
          No connectors are registered right now. This list reflects the live registry — check back as the platform
          adds them.
        </p>
      ) : (
        <ul className="mt-4 space-y-3">
          {connections.map((provider) => {
            const connection = provider.connection;
            const confirming = confirmingProvider === provider.provider;
            return (
              <li key={provider.provider} className="rounded-2xl border border-neutral-200 p-4 sm:p-5">
                <h3 className="text-base font-semibold text-neutral-900">{provider.displayName}</h3>
                <p className="mt-1 text-sm text-neutral-600">{provider.blurb}</p>
                {connection ? (
                  <div className="mt-2 space-y-1 text-sm text-neutral-700">
                    <p>
                      Connected
                      {connection.accountLogin ? ` as ${connection.accountLogin}` : ''}
                      {connection.accountName ? ` (${connection.accountName})` : ''} · since{' '}
                      {formatDate(connection.connectedAt)} · last used {formatDate(connection.lastUsedAt)}
                    </p>
                    <p className="text-xs text-neutral-500">Status: {connection.status}</p>
                    {connection.scopes && connection.scopes.length > 0 && (
                      <p className="text-xs text-neutral-500">Scopes: {connection.scopes.join(', ')}</p>
                    )}
                    {confirming ? (
                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        <span className="text-sm font-medium text-neutral-900">Disconnect?</span>
                        <button
                          type="button"
                          onClick={() => void disconnectProvider(provider.provider, provider.displayName)}
                          disabled={disconnectingProvider !== null}
                          className="rounded-lg bg-red-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
                        >
                          {disconnectingProvider === provider.provider ? 'Disconnecting…' : 'Confirm'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmingProvider(null)}
                          disabled={disconnectingProvider !== null}
                          className="rounded-lg border border-neutral-300 px-4 py-2 text-sm font-semibold text-neutral-900 disabled:opacity-50"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmingProvider(provider.provider)}
                        className="mt-2 rounded-lg border border-neutral-300 px-4 py-2 text-sm font-semibold text-neutral-900"
                      >
                        Disconnect
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="mt-2">
                    <p className="text-sm text-neutral-600">Not connected yet.</p>
                    <button
                      type="button"
                      onClick={() => void connectProvider(provider.provider)}
                      disabled={connectingProvider !== null || !provider.platformConfigured}
                      className="mt-2 rounded-lg bg-neutral-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
                    >
                      {connectingProvider === provider.provider
                        ? 'Connecting…'
                        : provider.platformConfigured
                          ? `Connect ${provider.displayName}`
                          : 'Connection is not available yet'}
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      <p className="mt-6 text-sm text-neutral-500">
        More connectors arrive as the platform adds them — this list always reflects the live registry.
      </p>
    </div>
  );
}
