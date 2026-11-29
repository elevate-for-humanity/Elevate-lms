'use client';

import { siteUrls } from '@/lib/utils/site-urls';
import { DashboardVideoCalls } from '@/components/communications/DashboardVideoCalls';

import { usePathname, useSearchParams } from 'next/navigation';
import { AdminNavShell } from '@/components/admin/AdminNavShell';
import { AdminMobileDock } from '@/components/admin/AdminMobileDock';
import { CommunicationTodos } from '@/components/communications/CommunicationTodos';
import type { NavSection } from '@/lib/admin/nav-config';

export function AdminApplicationChrome({
  children,
  navSections,
  staffInbox = false,
  notices,
}: {
  children: React.ReactNode;
  navSections: NavSection[];
  staffInbox?: boolean;
  notices?: React.ReactNode;
}) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  // Staff owns a separate, server-authorized shell. Never mount the platform
  // administrator menu, inbox notices, or mobile dock around that workspace.
  if (pathname === '/staff-portal' || pathname.startsWith('/staff-portal/') || (staffInbox && pathname === '/phone/email')) {
    return (
      <div data-elevate-staff-shell className="min-h-dvh min-w-0 bg-white">
        {children}
      </div>
    );
  }
  // Elevate Mail is its own installed app (own manifest, worker, and scope).
  // It never wears the Admin shell: no administrator menu, notices, or dock.
  if (pathname === '/mail' || pathname.startsWith('/mail/')) {
    return (
      <div data-elevate-mail-shell className="min-h-dvh min-w-0 bg-white">
        {children}
      </div>
    );
  }
  // Phone owns a dedicated shell, just as Mail does on this shared origin.
  if (pathname === '/phone' || pathname.startsWith('/phone/')) {
    return (
      <div data-elevate-phone-shell className="min-h-dvh min-w-0 bg-slate-50 [--phone-dock-height:calc(4rem+env(safe-area-inset-bottom))]">
        {children}
      </div>
    );
  }
  // Embedded tools retain their server authentication; only duplicate chrome is omitted.
  if (searchParams.get('embedded') === 'studio') {
    return (
      <div data-elevate-embedded-tool className="min-h-dvh min-w-0 bg-white">
        {children}
      </div>
    );
  }
  // Sign-in and account recovery are public forms, not dashboard documents.
  // Fixed dashboard navigation can cover their fields when a mobile keyboard opens.
  if (pathname === '/login' || pathname.startsWith('/auth/')) {
    return (
      <div data-elevate-auth-shell className="min-h-dvh min-w-0 bg-slate-950">
        {children}
      </div>
    );
  }
  // Only the conversation workspace owns the viewport. Tool pages such as
  // Course Builder are ordinary documents and must retain the Admin header and
  // browser scrolling.
  const studioOwnsViewport = pathname === '/studio' || pathname === '/studio/browser';

  return (
    <div
      data-elevate-dashboard-shell={studioOwnsViewport ? 'studio' : 'admin'}
      className={
        studioOwnsViewport
          ? 'fixed inset-0 z-40 flex h-dvh min-w-0 flex-col overflow-hidden bg-white'
          : 'min-h-dvh min-w-0 overflow-x-clip bg-slate-50'
      }
    >
      {!studioOwnsViewport ? notices : null}
      {/* Studio keeps these live notices inside its own navigation so they do
          not subtract height from the full-viewport conversation workspace. */}
      {!studioOwnsViewport ? <CommunicationTodos inboxPath="/phone/email" /> : null}
      {!studioOwnsViewport ? <AdminNavShell navSections={navSections} /> : null}
      <main
        data-elevate-dashboard-content
        className={
          studioOwnsViewport
            ? 'admin-studio-viewport min-h-0 min-w-0 flex-1 overflow-hidden'
            : 'min-w-0 overflow-x-clip pb-[calc(5rem+env(safe-area-inset-bottom))] lg:pb-0'
        }
      >
        {(pathname === '/dashboard' || pathname === '/instructor/dashboard') && (
          <a
            href={`${siteUrls.lms}/portal-guide?portal=${pathname === '/dashboard' ? 'administrator' : 'instructor'}`}
            className="mx-4 mt-4 inline-flex min-h-11 items-center rounded-lg border bg-white px-4 text-sm font-bold text-blue-800"
          >
            Orientation and FAQs
          </a>
        )}
        {children}
      </main>
      {!pathname.endsWith('/phone') ? <DashboardVideoCalls /> : null}
      {!studioOwnsViewport ? <AdminMobileDock /> : null}
    </div>
  );
}
