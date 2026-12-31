'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Image from 'next/image';
import { InvictaStudioApp } from '@/apps/marketing/app/apps/invicta/studio/InvictaStudioApp';
import { InvictaChat } from './InvictaChat';
import { InvictaPlugins } from './InvictaPlugins';
import { InvictaLibrary } from './InvictaLibrary';
import { InvictaSpaces } from './InvictaSpaces';
import { InvictaGoals } from './InvictaGoals';
import { InvictaIdeas } from './InvictaIdeas';
import { InvictaFeed } from './InvictaFeed';
import { InvictaConnectors } from './InvictaConnectors';
import { InvictaUsage } from './InvictaAccount';
import { InvictaSettings } from './InvictaSettings';

/**
 * Invicta app shell — rebuilt to the reference layout standard
 * (chatgpt-layout-study-20261226.md):
 *
 * The chrome spends ~0% of the screen. A slim top bar (drawer button,
 * wordmark, new chat) is all that frames the work; navigation is a
 * slide-over drawer — New chat, Invicta's areas as first-class grouped
 * rows, Recents (job threads, newest first), and a profile row pinned
 * at the bottom that opens Settings. No hero, no credit block, no tab
 * bar: credits live on the Usage page, account in exactly two places
 * (the drawer profile row and Settings). Customers without access
 * never see the shell — the Studio app renders its gated screen.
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

export type HubView =
  | 'chat'
  | 'studio'
  | 'plugins'
  | 'library'
  | 'spaces'
  | 'goals'
  | 'ideas'
  | 'feed'
  | 'connectors'
  | 'usage'
  | 'settings';

const DRAWER_GROUPS: Array<Array<{ id: HubView; label: string }>> = [
  [
    { id: 'chat', label: 'Chat' },
    { id: 'studio', label: 'Studio' },
    { id: 'plugins', label: 'Plugins' },
    { id: 'library', label: 'Library' },
  ],
  [
    { id: 'spaces', label: 'Spaces' },
    { id: 'goals', label: 'Goals' },
    { id: 'ideas', label: 'Ideas' },
    { id: 'feed', label: 'Feed' },
  ],
  [{ id: 'connectors', label: 'Connectors' }],
];

/** Anchors that live inside the Studio (Jobs) view. */
const STUDIO_SECTION_HASHES = new Set([
  '#workspace',
  '#direct-a-job',
  '#connected-accounts',
  '#site-grade',
  '#credit-history',
  '#defaults',
  '#billing',
]);

type RecentJob = { id: string; goal: string; status: string; created_at: string };

type SearchResults = {
  jobs: Array<{ id: string; goal: string; status: string }>;
  deliverables: Array<{ id: string; name: string; runId: string | null; runGoal: string | null }>;
  spaces: Array<{ id: string; name: string }>;
  plugins: Array<{ slug: string; name: string }>;
};

function BrandMark({ size }: { size: number }) {
  return (
    <span
      className="block shrink-0 overflow-hidden rounded-lg ring-1 ring-amber-500/40"
      style={{ width: size, height: size }}
    >
      <Image
        src="/images/invicta/invicta-logo-full.jpg"
        alt="Invicta — the golden phoenix"
        width={128}
        height={128}
        className="h-full w-full object-cover"
      />
    </span>
  );
}

export function InvictaHubApp({
  userEmail,
  access,
  subscription,
  initialGoal,
  demoClaim,
}: {
  userEmail: string;
  access: AccessProp;
  subscription: SubscriptionProp;
  initialGoal?: string;
  demoClaim?: string;
}) {
  const [view, setView] = useState<HubView>(initialGoal ? 'studio' : 'chat');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [chatKey, setChatKey] = useState(0);
  const [recents, setRecents] = useState<RecentJob[]>([]);
  const [pendingSection, setPendingSection] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchData, setSearchData] = useState<SearchResults | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const demoClaimAttemptedRef = useRef<string>('');

  const planWord = (subscription?.plan || access.plan || '').toString().replace(/^invicta-/i, '') || '—';

  const loadRecents = useCallback(async () => {
    try {
      const res = await fetch('/api/apps/invicta/jobs', { cache: 'no-store' });
      if (!res.ok) return;
      const data = (await res.json()) as { jobs?: RecentJob[] };
      setRecents((data.jobs ?? []).slice(0, 8));
    } catch {
      // Recents are supplementary; the drawer works without them.
    }
  }, []);

  useEffect(() => {
    if (access.allowed) void loadRecents();
  }, [access.allowed, view, loadRecents]);

  const go = useCallback((next: HubView) => {
    setView(next);
    setDrawerOpen(false);
    setSearchOpen(false);
  }, []);

  const newChat = useCallback(() => {
    setChatKey((key) => key + 1);
    go('chat');
    window.scrollTo({ top: 0 });
  }, [go]);

  const openStudioSection = useCallback(
    (hash: string) => {
      setView('studio');
      setDrawerOpen(false);
      setPendingSection(hash);
    },
    [],
  );

  const openJob = useCallback(
    (runId: string) => {
      setView('studio');
      setDrawerOpen(false);
      setSearchOpen(false);
      window.location.hash = `job-${runId}`;
      // StudioApp listens for this (and reads the hash on mount).
      setTimeout(() => {
        window.dispatchEvent(new CustomEvent('invicta:open-job', { detail: runId }));
      }, 60);
    },
    [],
  );

  // Scroll to a requested Studio section once the view has rendered.
  useEffect(() => {
    if (!pendingSection || view !== 'studio') return;
    const target = pendingSection;
    setPendingSection(null);
    const timer = setTimeout(() => {
      document.querySelector(target)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 150);
    return () => clearTimeout(timer);
  }, [pendingSection, view]);

  // Honor an anchor on arrival (chat error links, library rows).
  useEffect(() => {
    if (!access.allowed) return;
    const hash = window.location.hash;
    if (STUDIO_SECTION_HASHES.has(hash)) openStudioSection(hash);
    else if (hash === '#connectors') setView('connectors');
    else if (hash === '#plugins') setView('plugins');
    else if (hash === '#usage') setView('usage');
    else if (hash === '#settings') setView('settings');
    // Arrival only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [access.allowed]);

  // Demo claim (Dec 31, 2026): a visitor who watched their goal
  // built as a real demo job on the homepage lands here with the
  // claim token. Once they hold access (the free trial counts),
  // move that job into their own account and open it — conversion
  // continues the same work. A failed claim leaves the initialGoal
  // prefill standing, so the visitor's words are never lost.
  useEffect(() => {
    const token = (demoClaim ?? '').trim();
    if (!token || !access.allowed) return;
    if (demoClaimAttemptedRef.current === token) return;
    demoClaimAttemptedRef.current = token;
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch('/api/apps/invicta/demo/claim', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ claimToken: token }),
        });
        const payload = (await res.json().catch(() => null)) as { runId?: string } | null;
        if (cancelled || !res.ok || !payload?.runId) return;
        await loadRecents();
        if (!cancelled) openJob(payload.runId);
      } catch {
        // The goal text already rode in as trial_job — nothing is lost.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [access.allowed, demoClaim, loadRecents, openJob]);

  // Global search: one field across jobs, deliverables, spaces, plugins.
  useEffect(() => {
    if (!searchOpen) return;
    searchInputRef.current?.focus();
    if (searchData) return;
    (async () => {
      try {
        const [jobsRes, libraryRes, spacesRes, pluginsRes] = await Promise.all([
          fetch('/api/apps/invicta/jobs', { cache: 'no-store' }),
          fetch('/api/apps/invicta/library', { cache: 'no-store' }),
          fetch('/api/apps/invicta/spaces', { cache: 'no-store' }),
          fetch('/api/apps/invicta/plugins', { cache: 'no-store' }),
        ]);
        const jobs = jobsRes.ok ? ((await jobsRes.json()) as { jobs?: SearchResults['jobs'] }).jobs ?? [] : [];
        const library = libraryRes.ok
          ? ((await libraryRes.json()) as { items?: SearchResults['deliverables'] }).items ?? []
          : [];
        const spaces = spacesRes.ok
          ? ((await spacesRes.json()) as { spaces?: SearchResults['spaces'] }).spaces ?? []
          : [];
        const plugins = pluginsRes.ok
          ? ((await pluginsRes.json()) as { plugins?: SearchResults['plugins'] }).plugins ?? []
          : [];
        setSearchData({ jobs, deliverables: library, spaces, plugins });
      } catch {
        setSearchData({ jobs: [], deliverables: [], spaces: [], plugins: [] });
      }
    })();
  }, [searchOpen, searchData]);

  if (!access.allowed) {
    return <InvictaStudioApp userEmail={userEmail} access={access} subscription={subscription} initialGoal={initialGoal} />;
  }

  const q = searchQuery.trim().toLowerCase();
  const match = (text: string) => text.toLowerCase().includes(q);
  const foundJobs = searchData && q ? searchData.jobs.filter((job) => match(job.goal)).slice(0, 6) : [];
  const foundDeliverables =
    searchData && q ? searchData.deliverables.filter((item) => match(item.name)).slice(0, 6) : [];
  const foundSpaces = searchData && q ? searchData.spaces.filter((space) => match(space.name)).slice(0, 6) : [];
  const foundPlugins =
    searchData && q ? searchData.plugins.filter((plugin) => match(plugin.name)).slice(0, 6) : [];

  const drawerRow = (entry: { id: HubView; label: string }) => (
    <button
      key={entry.id}
      type="button"
      onClick={() => go(entry.id)}
      aria-current={view === entry.id ? 'page' : undefined}
      className={`flex w-full items-center rounded-lg px-3 py-2 text-left text-[15px] transition ${
        view === entry.id
          ? 'bg-amber-50 font-semibold text-amber-900'
          : 'font-medium text-neutral-700 hover:bg-neutral-50 hover:text-neutral-900'
      }`}
    >
      {entry.label}
    </button>
  );

  return (
    <div className="min-h-screen bg-white text-neutral-900">
      {/* Slim top bar: drawer button, wordmark, new chat. Nothing else. */}
      <header className="sticky top-0 z-30 flex items-center justify-between gap-2 border-b border-neutral-100 bg-white/95 px-3 py-2 backdrop-blur sm:px-4">
        <div className="flex min-w-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => setDrawerOpen(true)}
            aria-label="Open navigation"
            className="rounded-lg p-2 text-neutral-700 transition hover:bg-neutral-100 hover:text-neutral-900"
          >
            <svg className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" viewBox="0 0 24 24" aria-hidden>
              <path d="M4 7h16M4 12h16M4 17h16" />
            </svg>
          </button>
          <p className="truncate text-sm font-black uppercase tracking-[0.18em] text-neutral-900">
            Invicta <span className="font-semibold normal-case tracking-normal text-amber-700">Studio</span>
          </p>
        </div>
        <button
          type="button"
          onClick={newChat}
          className="flex shrink-0 items-center gap-1.5 rounded-full border border-neutral-300 px-3 py-1.5 text-xs font-semibold text-neutral-800 transition hover:border-amber-400 hover:bg-amber-50"
        >
          <svg className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24" aria-hidden>
            <path d="M12 20h9" />
            <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
          </svg>
          New chat
        </button>
      </header>

      <main className="mx-auto w-full max-w-3xl px-4 pb-16 pt-5 sm:pt-8">
        {view === 'chat' && (
          <InvictaChat key={chatKey} onOpenStudio={openJob} onOpenUsage={() => setView('usage')} />
        )}
        {view === 'studio' && <InvictaStudioApp userEmail={userEmail} access={access} subscription={subscription} initialGoal={initialGoal} />}
        {view === 'plugins' && <InvictaPlugins />}
        {view === 'library' && <InvictaLibrary onOpenJob={openJob} />}
        {view === 'spaces' && <InvictaSpaces />}
        {view === 'goals' && <InvictaGoals />}
        {view === 'ideas' && (
          <InvictaIdeas
            onNavigate={(href) => {
              if (href === '#connectors') go('connectors');
              else if (href === '#workspace' || href === '#studio') openStudioSection('#workspace');
            }}
          />
        )}
        {view === 'feed' && <InvictaFeed />}
        {view === 'connectors' && (
          <div>
            <h2 className="text-xl font-bold text-neutral-900">Connectors</h2>
            <p className="mt-1 text-sm text-neutral-600">
              Optional connections. The app works without them — a job asks only when it needs one.
            </p>
            <div className="mt-4">
              <InvictaConnectors />
            </div>
          </div>
        )}
        {view === 'usage' && (
          <InvictaUsage userEmail={userEmail} access={access} subscription={subscription} />
        )}
        {view === 'settings' && (
          <InvictaSettings
            userEmail={userEmail}
            access={access}
            subscription={subscription}
            onOpenUsage={() => setView('usage')}
            onOpenStudioSection={openStudioSection}
          />
        )}
      </main>

      {/* Slide-over drawer */}
      {drawerOpen && (
        <div className="fixed inset-0 z-40" role="dialog" aria-modal="true" aria-label="Invicta navigation">
          <button
            type="button"
            aria-label="Close navigation"
            onClick={() => setDrawerOpen(false)}
            className="absolute inset-0 h-full w-full cursor-default bg-neutral-900/40"
          />
          <div className="absolute inset-y-0 left-0 flex w-[300px] max-w-[85vw] flex-col bg-white shadow-xl">
            <div className="flex items-center justify-between px-4 pb-1 pt-4">
              <div className="flex items-center gap-2.5">
                <BrandMark size={30} />
                <p className="text-sm font-black uppercase tracking-[0.18em] text-neutral-900">Invicta</p>
              </div>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                aria-label="Close"
                className="rounded-lg p-1.5 text-neutral-500 transition hover:bg-neutral-100 hover:text-neutral-900"
              >
                <svg className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" viewBox="0 0 24 24" aria-hidden>
                  <path d="M6 6l12 12M18 6L6 18" />
                </svg>
              </button>
            </div>

            <div className="px-3 pt-2">
              <button
                type="button"
                onClick={() => {
                  setDrawerOpen(false);
                  setSearchOpen(true);
                }}
                className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-[15px] font-medium text-neutral-700 transition hover:bg-neutral-50 hover:text-neutral-900"
              >
                <svg className="h-5 w-5 shrink-0" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" viewBox="0 0 24 24" aria-hidden>
                  <circle cx="11" cy="11" r="7" />
                  <path d="m20 20-3.5-3.5" />
                </svg>
                Search
              </button>
              <button
                type="button"
                onClick={newChat}
                className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-[15px] font-semibold text-neutral-900 transition hover:bg-neutral-50"
              >
                <svg className="h-5 w-5 shrink-0" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24" aria-hidden>
                  <path d="M12 20h9" />
                  <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
                </svg>
                New chat
              </button>
            </div>

            <div className="mt-2 flex-1 overflow-y-auto px-3 pb-3">
              {DRAWER_GROUPS.map((group, index) => (
                <div key={index} className={index > 0 ? 'mt-3 border-t border-neutral-100 pt-3' : ''}>
                  {group.map(drawerRow)}
                </div>
              ))}

              <div className="mt-3 border-t border-neutral-100 pt-3">
                <p className="px-3 pb-1 text-xs font-semibold uppercase tracking-wide text-neutral-400">Recents</p>
                {recents.length === 0 ? (
                  <p className="px-3 py-1 text-sm text-neutral-500">No jobs yet — your job threads will live here.</p>
                ) : (
                  recents.map((job) => (
                    <button
                      key={job.id}
                      type="button"
                      onClick={() => openJob(job.id)}
                      className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left transition hover:bg-neutral-50"
                    >
                      <span
                        className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                          job.status === 'completed'
                            ? 'bg-emerald-500'
                            : job.status === 'failed' || job.status === 'canceled'
                              ? 'bg-red-400'
                              : 'bg-amber-500'
                        }`}
                        aria-hidden
                      />
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-medium text-neutral-800">{job.goal}</span>
                        <span className="block text-xs text-neutral-400">{job.status}</span>
                      </span>
                    </button>
                  ))
                )}
              </div>
            </div>

            {/* Profile row, pinned: the account's front door. */}
            <button
              type="button"
              onClick={() => go('settings')}
              className="flex items-center gap-3 border-t border-neutral-200 px-4 py-3 text-left transition hover:bg-neutral-50"
            >
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-amber-100 text-sm font-bold text-amber-900">
                {(userEmail.trim()[0] ?? 'I').toUpperCase()}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold text-neutral-900">{userEmail}</span>
                <span className="block text-xs capitalize text-neutral-500">{planWord} plan</span>
              </span>
              <svg className="h-5 w-5 shrink-0 text-neutral-400" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24" aria-hidden>
                <circle cx="12" cy="12" r="3" />
                <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h0a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h0a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v0a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z" />
              </svg>
            </button>
          </div>
        </div>
      )}

      {/* Global search overlay */}
      {searchOpen && (
        <div className="fixed inset-0 z-40 bg-white" role="dialog" aria-modal="true" aria-label="Search Invicta">
          <div className="mx-auto w-full max-w-3xl px-4 pt-5">
            <div className="flex items-center gap-2">
              <input
                ref={searchInputRef}
                type="search"
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                placeholder="Search jobs, deliverables, spaces, plugins…"
                className="w-full rounded-full border border-neutral-300 px-4 py-2.5 text-base text-neutral-900 focus:border-neutral-900 focus:outline-none"
                aria-label="Search Invicta"
              />
              <button
                type="button"
                onClick={() => setSearchOpen(false)}
                className="shrink-0 rounded-full px-3 py-2 text-sm font-semibold text-neutral-700 hover:text-neutral-900"
              >
                Close
              </button>
            </div>
            <div className="mt-5 space-y-6 overflow-y-auto pb-10">
              {q && foundJobs.length > 0 && (
                <section>
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-neutral-400">Jobs</h3>
                  <ul className="mt-2 divide-y divide-neutral-100">
                    {foundJobs.map((job) => (
                      <li key={job.id}>
                        <button type="button" onClick={() => openJob(job.id)} className="block w-full py-2.5 text-left">
                          <span className="block truncate text-sm font-medium text-neutral-900">{job.goal}</span>
                          <span className="text-xs text-neutral-500">{job.status}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
              {q && foundDeliverables.length > 0 && (
                <section>
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-neutral-400">Deliverables</h3>
                  <ul className="mt-2 divide-y divide-neutral-100">
                    {foundDeliverables.map((item) => (
                      <li key={item.id}>
                        <button
                          type="button"
                          onClick={() => (item.runId ? openJob(item.runId) : go('library'))}
                          className="block w-full py-2.5 text-left"
                        >
                          <span className="block truncate text-sm font-medium text-neutral-900">{item.name}</span>
                          {item.runGoal && <span className="text-xs text-neutral-500">{item.runGoal}</span>}
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
              {q && foundSpaces.length > 0 && (
                <section>
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-neutral-400">Spaces</h3>
                  <ul className="mt-2 divide-y divide-neutral-100">
                    {foundSpaces.map((space) => (
                      <li key={space.id}>
                        <button type="button" onClick={() => go('spaces')} className="block w-full py-2.5 text-left text-sm font-medium text-neutral-900">
                          {space.name}
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
              {q && foundPlugins.length > 0 && (
                <section>
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-neutral-400">Plugins</h3>
                  <ul className="mt-2 divide-y divide-neutral-100">
                    {foundPlugins.map((plugin) => (
                      <li key={plugin.slug}>
                        <button type="button" onClick={() => go('plugins')} className="block w-full py-2.5 text-left text-sm font-medium text-neutral-900">
                          {plugin.name}
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
              {q && foundJobs.length + foundDeliverables.length + foundSpaces.length + foundPlugins.length === 0 && (
                <p className="text-sm text-neutral-500">
                  {searchData ? `Nothing matches “${searchQuery.trim()}”.` : 'Loading…'}
                </p>
              )}
              {!q && <p className="text-sm text-neutral-500">One search across everything in your Invicta.</p>}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
