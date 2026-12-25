'use client';

import { useCallback, useEffect, useState } from 'react';
import { InvictaStudioApp } from '@/apps/marketing/app/apps/invicta/studio/InvictaStudioApp';
import { InvictaChat } from './InvictaChat';
import { InvictaLibrary } from './InvictaLibrary';
import { InvictaSpaces } from './InvictaSpaces';
import { InvictaGoals } from './InvictaGoals';
import { InvictaIdeas } from './InvictaIdeas';
import { InvictaFeed } from './InvictaFeed';
import { InvictaConnectors } from './InvictaConnectors';
import { InvictaPlugins } from './InvictaPlugins';

/**
 * Invicta hub shell.
 *
 * One surface for the whole customer app: Chat is home, and Studio,
 * Library, Spaces, Goals, Ideas, Feed, and Connectors sit behind a
 * tab nav. Customers without access never see the shell — the Studio
 * app renders its gated screen directly, exactly as before.
 */

type AccessProp = {
  allowed: boolean;
  isAdmin: boolean;
  plan: string;
  status: string;
  reason: string | null;
  upgradeUrl: string | null;
};

type SubscriptionProp = {
  status: string;
  plan: string;
  trialEndsAt: string | null;
  currentPeriodEnd: string | null;
} | null;

type HubTab = 'chat' | 'studio' | 'plugins' | 'library' | 'spaces' | 'goals' | 'ideas' | 'feed' | 'connectors';

const TABS: Array<{ id: HubTab; label: string }> = [
  { id: 'chat', label: 'Chat' },
  { id: 'studio', label: 'Studio' },
  { id: 'plugins', label: 'Plugins' },
  { id: 'library', label: 'Library' },
  { id: 'spaces', label: 'Spaces' },
  { id: 'goals', label: 'Goals' },
  { id: 'ideas', label: 'Ideas' },
  { id: 'feed', label: 'Feed' },
  { id: 'connectors', label: 'Connectors' },
];

export function InvictaHubApp({
  userEmail,
  access,
  subscription,
}: {
  userEmail: string;
  access: AccessProp;
  subscription: SubscriptionProp;
}) {
  const [tab, setTab] = useState<HubTab>('chat');
  const [creditBalance, setCreditBalance] = useState<number | null>(null);

  const loadCreditBalance = useCallback(async () => {
    try {
      const res = await fetch('/api/apps/invicta/account', { cache: 'no-store' });
      if (!res.ok) return;
      const data = (await res.json()) as { creditBalance?: number | null };
      if (typeof data.creditBalance === 'number') setCreditBalance(data.creditBalance);
    } catch {
      // The chip is supplementary; each surface carries its own state.
    }
  }, []);

  useEffect(() => {
    if (!access.allowed) return;
    void loadCreditBalance();
  }, [access.allowed, tab, loadCreditBalance]);

  const handleNavigate = useCallback((href: string) => {
    if (href === '#connectors') {
      setTab('connectors');
    } else if (href === '#workspace' || href === '#studio') {
      setTab('studio');
    }
  }, []);

  if (!access.allowed) {
    return <InvictaStudioApp userEmail={userEmail} access={access} subscription={subscription} />;
  }

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-3xl flex-col px-4 py-6 sm:py-10">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-neutral-500">Invicta Studio</p>
          <p className="mt-1 text-sm text-neutral-500">{userEmail}</p>
        </div>
        <div className="rounded-xl border border-neutral-200 px-4 py-3 text-right">
          <p className="text-xs uppercase tracking-wide text-neutral-500">Credit balance</p>
          <p className="text-2xl font-bold text-neutral-900">{creditBalance ?? '—'}</p>
        </div>
      </header>

      <nav aria-label="Invicta sections" className="mt-5 flex flex-wrap gap-1 border-b border-neutral-200">
        {TABS.map((entry) => (
          <button
            key={entry.id}
            type="button"
            onClick={() => setTab(entry.id)}
            aria-current={tab === entry.id ? 'page' : undefined}
            className={`rounded-t-lg px-3 py-2 text-sm font-semibold ${
              tab === entry.id
                ? 'bg-neutral-900 text-white'
                : 'text-neutral-600 hover:bg-neutral-100 hover:text-neutral-900'
            }`}
          >
            {entry.label}
          </button>
        ))}
      </nav>

      <div className="mt-6">
        {tab === 'chat' && <InvictaChat onOpenStudio={() => setTab('studio')} />}
        {tab === 'studio' && (
          <InvictaStudioApp userEmail={userEmail} access={access} subscription={subscription} />
        )}
        {tab === 'plugins' && <InvictaPlugins />}
        {tab === 'library' && <InvictaLibrary />}
        {tab === 'spaces' && <InvictaSpaces />}
        {tab === 'goals' && <InvictaGoals />}
        {tab === 'ideas' && <InvictaIdeas onNavigate={handleNavigate} />}
        {tab === 'feed' && <InvictaFeed />}
        {tab === 'connectors' && <InvictaConnectors />}
      </div>
    </main>
  );
}
