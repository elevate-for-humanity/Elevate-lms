// Server Component - NO 'use client'
// This header renders on the server and is visible even with JS disabled.
// Marketing has exactly one header owner: apps/marketing/app/layout.tsx.

import Link from 'next/link';
import LogoImage from '@/components/site/LogoImage';
import HeaderMobileMenu from './HeaderMobileMenu.client';
import HeaderDesktopNav from './HeaderDesktopNav';
import { NAV_ITEMS } from '@/lib/navigation';
import { ROUTES } from '@/lib/navigation/routes';
import { PLATFORM_DEFAULTS } from '@/lib/config/platform-config';
import { getPublicRuntimeService } from '@/lib/health/public-runtime-service';
import StoreHeader from '@/components/store/StoreHeader';

export default function Header() {
  if (getPublicRuntimeService() === 'store') return <StoreHeader />;
  return (
    <header
      className="relative z-[100] isolate h-14 overflow-visible border-b border-slate-200 bg-white shadow-sm sm:h-[60px]"
      role="banner"
      data-site-header
      data-header-owner="marketing-root"
    >
      <div className="flex h-full w-full items-center justify-start gap-2 px-3 xl:px-4 2xl:px-5 min-[1680px]:gap-3">
        <Link
          href="/"
          className="flex min-w-0 flex-shrink-0 items-center gap-2"
          aria-label={`${PLATFORM_DEFAULTS.orgName} home`}
        >
          {/* No `priority` here (owner ruling, Dec 27, 2026): priority made
              Next preload /images/logo.png into every response and paint
              the logo ahead of the page's own content — the logo flash
              seen on the homepage and every platform page. The header
              stays the page's normal header; its logo now loads eagerly
              WITH the page, never before it. */}
          <LogoImage
            alt="Elevate"
            width={32}
            height={40}
            sizes="32px"
            loading="eager"
            className="h-10 w-8 shrink-0 object-contain"
            style={{ width: 32, height: 40 }}
          />
          <span className="hidden whitespace-nowrap text-sm font-extrabold tracking-tight text-slate-950 min-[1680px]:inline">
            Elevate for Humanity
          </span>
        </Link>

        {/* One responsive contract: compact widths use the drawer; wider screens
            use the horizontal desktop navigation. Reserve the brand wordmark for
            wider screens so the navigation cannot cover Sign In or Apply.
            Keep the drawer's resize and CSS breakpoints in sync. */}
        <div className="hidden min-w-0 flex-1 justify-center overflow-visible min-[1440px]:flex">
          <HeaderDesktopNav items={NAV_ITEMS} />
        </div>

        <div className="flex min-w-0 flex-shrink-0 flex-nowrap items-center justify-end gap-1.5">
          <div className="hidden flex-nowrap items-center gap-2 min-[1440px]:flex">
            <Link
              href={ROUTES.login}
              className="inline-flex min-h-11 items-center whitespace-nowrap px-1.5 py-2 text-[13px] font-semibold text-slate-800 hover:text-slate-950 xl:px-2 xl:text-sm"
            >
              Sign In
            </Link>
            <Link
              href={ROUTES.applicationOptions}
              className="inline-flex min-h-11 items-center whitespace-nowrap rounded-lg bg-brand-red-600 px-2.5 py-2 text-[13px] font-bold text-white hover:bg-brand-red-700 xl:px-3 xl:text-sm"
            >
              Apply
            </Link>
          </div>

          {/* Phones, tablets, and compact laptops use the dedicated drawer
              for navigation, but Sign In stays visible at every width: it
              was previously only inside the drawer below 1440px, so most
              laptop and phone visitors saw no sign-in link at all (and the
              drawer trigger is disabled until hydration). This is a plain
              server-rendered link, so it works before/without JS. */}
          <div className="flex flex-nowrap items-center gap-1 min-[1440px]:hidden">
            <Link
              href={ROUTES.login}
              className="inline-flex min-h-11 items-center whitespace-nowrap px-1.5 py-2 text-[13px] font-semibold text-slate-800 hover:text-slate-950 sm:px-2 sm:text-sm"
            >
              Sign In
            </Link>
            <span
              className="hidden whitespace-nowrap text-sm font-bold text-slate-700 sm:inline"
              aria-hidden="true"
            >
              Menu
            </span>
            <HeaderMobileMenu items={NAV_ITEMS} />
          </div>
        </div>
      </div>
    </header>
  );
}
