'use client';
import { actionableNoticeFilter, actionableNotices } from '@/lib/notifications/actionable-notices';
import { PwaAlertListener } from '@/components/notifications/PwaAlertListener';
import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
export function CommunicationTodos({
  inboxPath = '/communications/email',
  embedded = false,
  useLmsInbox = false,
}: {
  inboxPath?: string;
  embedded?: boolean;
  useLmsInbox?: boolean;
}) {
  const pathname = usePathname();
  const authPage = /\/(login|signup|reset-password|auth)(\/|$)/.test(pathname);
  const holderPage = /^\/program-holder(\/|$)/.test(pathname);
  // Dec 7, 2026: on Workforce portal pages this header rendered the internal
  // "Interoffice email" (Communications Hub) link and an "Alert settings"
  // link keyed to the signed-in account — for a workforce partner (or an
  // admin's partner preview) that drops them into Elevate's internal mail
  // hub or another person's account settings. Suppress both under /workforce.
  const workforcePage = /^\/workforce(\/|$)/.test(pathname);
  const learnerPage = /^\/(lms|learner|student|apprentice)(\/|$)/.test(pathname);
  // Dec 7, 2026 (W4): the standalone workbook pages live OUTSIDE /lms (at
  // /workbooks), so the learner-surface rule missed them and the internal
  // "Interoffice email" / "Alert settings" pills rendered inside learner
  // workbook pages. Learner-role surfaces never render staff chrome.
  const workbookPage = /^\/workbooks(\/|$)/.test(pathname);
  const apprenticeWorkbookPage = /^\/apprentice\/workbook(\/|$)/.test(pathname);
  const internalChromeHidden = workforcePage || workbookPage || apprenticeWorkbookPage;
  const [signedIn, setSignedIn] = useState(false);
  const [activeUserId, setActiveUserId] = useState('');
  const [items, setItems] = useState<any[]>([]);
  const [loadError, setLoadError] = useState(false);
  useEffect(() => {
    if (authPage || (holderPage && !embedded)) return;
    let active = true;
    const db = createClient();
    let channel: any;
    let channelUser = '';
    let authTimer: ReturnType<typeof setTimeout> | undefined;
    const reads = new AbortController();
    let loading: Promise<any> | undefined;
    async function readNotifications() {
      const {
        data: { user },
      } = await db.auth.getUser();
      if (!active) return;
      if (!user) {
        if (active) {
          setItems([]);
          setSignedIn(false);
          setActiveUserId('');
        }
        return;
      }
      // The LMS has a session-scoped endpoint. Keep the initial read on the
      // same origin even during WebKit transitions between employer pages.
      if (useLmsInbox) {
        setSignedIn(true);
        setActiveUserId(user.id);
        if (channelUser !== user.id) setItems([]);
        const response = await fetch('/api/notifications?view=actionable', {
          cache: 'no-store', credentials: 'same-origin', signal: reads.signal,
        });
        if (!response.ok) throw new Error('LMS notifications unavailable');
        const result = await response.json();
        if (!active) return;
        if (result.userId !== user.id || !Array.isArray(result.notifications)) {
          setItems([]);
          throw new Error('LMS notification session changed');
        }
        setLoadError(false);
        setItems(actionableNotices(result.notifications).slice(0, 5));
        return user;
      }
      const { data, error } = await db
        .from('notifications')
        .select('id,title,message,action_url,action_label,created_at,idempotency_key,metadata')
        .eq('user_id', user.id)
        .eq('read', false)
        .or(actionableNoticeFilter())
        .in('type', ['message', 'announcement', 'reminder'])
        .order('created_at', { ascending: false })
        .limit(50)
        .abortSignal(reads.signal);
      if (active) {
        setSignedIn(true);
        setActiveUserId(user.id);
        setLoadError(Boolean(error));
        if (error) return user;
        setItems(actionableNotices(data || []).slice(0, 5));
      }
      return user;
    }
    function load() {
      // Auth events and realtime events can arrive during the initial read.
      // Share that read rather than launching competing notification queries.
      if (!loading) loading = readNotifications().catch(() => {
        if (active) setLoadError(true);
      }).finally(() => { loading = undefined; });
      return loading;
    }
    async function setup() {
      const user = await load();
      if (!active || !user || channelUser === user.id) return;
      if (channel) await db.removeChannel(channel);
      channelUser = user.id;
      channel = db
        .channel(`communication-todos:${user.id}`)
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'notifications', filter: `user_id=eq.${user.id}` },
          () => void load(),
        )
        .subscribe();
    }
    void setup();
    const { data: listener } = db.auth.onAuthStateChange(() => {
      if (authTimer) clearTimeout(authTimer);
      authTimer = setTimeout(() => void setup(), 0);
    });
    return () => {
      active = false;
      reads.abort();
      listener.subscription.unsubscribe();
      if (authTimer) clearTimeout(authTimer);
      if (channel) void db.removeChannel(channel);
    };
  }, [authPage, holderPage, embedded, useLmsInbox]);
  if (authPage) return null;
  const content = (
    <>
      {loadError && <p role="status">Messages are temporarily unavailable. Please try again shortly.</p>}
      {!embedded && !internalChromeHidden && (
        <nav aria-label="Interoffice communications">
          <a
            href={inboxPath}
            className="inline-flex min-h-11 items-center rounded-xl border border-blue-200 bg-white px-4 font-bold text-blue-900"
          >
            Interoffice email
          </a>
          {
            <a
              href={
                inboxPath === '/phone/email'
                  ? '/settings/notifications'
                  : '/account/settings/notifications'
              }
              className="ml-3 inline-flex min-h-11 items-center rounded-xl border border-slate-300 bg-white px-4 font-bold text-slate-900"
            >
              Alert settings
            </a>
          }
        </nav>
      )}
      {items.map((item) => (
        <article
          key={item.id}
          className="flex min-w-0 flex-wrap items-center gap-3 rounded-xl border-2 border-blue-300 bg-blue-50 p-4"
        >
          <div className="min-w-[min(100%,16rem)] flex-[1_1_16rem] break-words">
            <h2 className="break-words font-black text-blue-950">{item.title}</h2>
            <p className="mt-1 break-words text-sm text-slate-800">{item.message}</p>
          </div>
          <a
            href={
              item.action_url?.endsWith('/communications/email')
                ? inboxPath
                : item.action_url || inboxPath
            }
            className="rounded-lg bg-blue-700 px-4 py-2 font-bold text-white"
          >
            {item.action_label || 'Open email'}
          </a>
          <button
            type="button"
            onClick={async () => {
              const db = createClient();
              const { error } = await db
                .from('notifications')
                .update({ read: true, read_at: new Date().toISOString() })
                .eq('id', item.id);
              if (!error) setItems((current) => current.filter((n) => n.id !== item.id));
            }}
            className="rounded-lg border border-blue-300 px-3 py-2 font-bold text-blue-950"
          >
            Dismiss
          </button>
        </article>
      ))}
    </>
  );
  if (holderPage && !embedded) return <PwaAlertListener />;
  if (!signedIn) return null;
  return (
    <section
      aria-label="New email and communication to-dos"
      className="mx-auto my-3 w-full min-w-0 max-w-7xl space-y-2 overflow-x-hidden px-4"
    >
      {!embedded && <PwaAlertListener key={activeUserId} authenticatedUserId={activeUserId} />}
      {learnerPage ? (
        <details className="rounded-xl border border-slate-200 bg-white p-3">
          <summary className="cursor-pointer text-sm font-bold text-slate-700">
            Messages and reminders ({items.length})
          </summary>
          <div className="mt-3 space-y-2">{content}</div>
        </details>
      ) : (
        content
      )}
    </section>
  );
}
