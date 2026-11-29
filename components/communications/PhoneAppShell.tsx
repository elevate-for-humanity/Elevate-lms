'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { Phone, History, MessageSquare, Video, Settings } from 'lucide-react';

const tabs = [
  { label: 'Dial pad', href: '/phone/dial-pad', icon: Phone },
  { label: 'Calls', href: '/phone/inbox', icon: History },
  { label: 'Texts', href: '/phone/texts', icon: MessageSquare },
  { label: 'Video', href: '/phone/meetings', icon: Video },
  { label: 'Settings', href: '/phone', icon: Settings },
] as const;

export function PhoneAppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const HomeLink = pathname === '/phone/install' ? 'a' : Link;
  const install = pathname === '/phone/install';
  return (
    <div
      data-elevate-dashboard-shell={install ? undefined : 'phone'}
      className="min-h-dvh min-w-0 bg-slate-50 text-slate-950"
    >
      <header className="border-b border-slate-200 bg-white px-4 pb-3 pt-[max(0.75rem,env(safe-area-inset-top))]">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3">
          <HomeLink
            href="/phone/dial-pad"
            className="inline-flex min-h-11 items-center gap-3 font-extrabold text-blue-950"
          >
            <Phone className="h-6 w-6" aria-hidden="true" />
            <span>
              Elevate Phone
              <span className="block text-xs font-medium text-slate-600">(463) 240-1404</span>
            </span>
          </HomeLink>
          {!install && (
            <nav
              aria-label="Phone tools"
              className="flex flex-wrap gap-3 text-sm font-bold text-blue-900"
            >
              <Link
                className="inline-flex min-h-11 items-center"
                href="/phone/dial-pad#phone-voicemail"
              >
                Voicemail
              </Link>
              <Link
                className="inline-flex min-h-11 items-center"
                href="/phone/dial-pad#incoming-call-alert-mode"
              >
                Ringer
              </Link>
              <a className="inline-flex min-h-11 items-center" href="/dashboard">
                Admin
              </a>
            </nav>
          )}
        </div>
      </header>
      {/* Phone owns the shared workspace-frame contract without inheriting
          Admin navigation. Route pages retain their existing main landmark. */}
      <div
        data-elevate-dashboard-content={install ? undefined : true}
        className={install ? 'min-w-0' : 'min-w-0 pb-[calc(5rem+env(safe-area-inset-bottom))]'}
      >
        {children}
      </div>
      {!install && (
        <nav
          aria-label="Phone app navigation"
          className="fixed inset-x-0 bottom-0 z-[70] border-t border-slate-200 bg-white pb-[env(safe-area-inset-bottom)] shadow-lg"
        >
          <div className="mx-auto grid min-h-16 max-w-3xl grid-cols-5">
            {tabs.map(({ label, href, icon: Icon }) => {
              const selected =
                pathname === href || (href !== '/phone' && pathname.startsWith(`${href}/`));
              return (
                <Link
                  key={href}
                  href={href}
                  aria-current={selected ? 'page' : undefined}
                  className={`flex min-w-0 flex-col items-center justify-center gap-1 px-1 py-2 text-xs font-bold focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-700 ${selected ? 'bg-blue-50 text-blue-900' : 'text-slate-600'}`}
                >
                  <Icon className="h-5 w-5" aria-hidden="true" />
                  <span>{label}</span>
                </Link>
              );
            })}
          </div>
        </nav>
      )}
    </div>
  );
}
