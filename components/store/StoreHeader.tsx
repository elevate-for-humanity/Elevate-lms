import Link from 'next/link';
import LogoImage from '@/components/site/LogoImage';
import { storeSignInHref } from '@/lib/store/sign-in-return.mjs';
import { createClient } from '@/lib/supabase/server';
import { getVerifiedUser } from '@/lib/auth/resolve-session';

export default async function StoreHeader() {
  // The header must reflect the actual session: rendering a static "Sign In"
  // link unconditionally left signed-in buyers looking signed out. Resolve
  // the verified session the same way the store account pages do; any
  // verification failure falls back to the signed-out rendering rather than
  // breaking the header.
  let user: { email?: string | null } | null = null;
  try {
    const supabase = await createClient();
    const session = await getVerifiedUser(supabase);
    if (session.status === 'authenticated') user = session.user;
  } catch {
    user = null;
  }

  return (
    <header className="relative z-[100] border-b border-slate-200 bg-white" data-site-header data-header-owner="store-root">
      <div className="mx-auto max-w-7xl px-4 py-3 sm:flex sm:items-center sm:justify-between sm:gap-6">
        <div className="flex items-center justify-between gap-4 sm:gap-8">
          <Link href="/store" className="inline-flex min-w-0 items-center gap-2" aria-label="Elevate Store home">
            <LogoImage alt="Elevate" width={32} height={40} sizes="32px" priority className="h-10 w-8 shrink-0 object-contain" />
            <span className="whitespace-nowrap text-sm font-extrabold text-slate-950">Elevate Store</span>
          </Link>
          {user ? (
            <span className="inline-flex min-h-11 items-center gap-3 whitespace-nowrap px-2 text-sm font-semibold text-slate-800">
              <Link href="/store/orders" className="hover:underline">
                {user.email ?? 'My account'}
              </Link>
              <form method="post" action="/api/auth/signout" className="inline-flex">
                <button type="submit" className="min-h-11 font-semibold text-slate-800 hover:underline">
                  Sign Out
                </button>
              </form>
            </span>
          ) : (
            <Link href={storeSignInHref('/store')} className="inline-flex min-h-11 items-center whitespace-nowrap rounded-md px-2 text-sm font-semibold text-slate-800 hover:bg-slate-50">
              Sign In
            </Link>
          )}
        </div>
        <nav aria-label="Store navigation" className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm font-semibold text-slate-800 sm:mt-0">
          <Link href="/store" className="inline-flex min-h-11 items-center whitespace-nowrap hover:underline">Catalog</Link>
          <Link href="/store/apps" className="inline-flex min-h-11 items-center whitespace-nowrap hover:underline">Apps</Link>
          <Link href="/store/workbooks" className="inline-flex min-h-11 items-center whitespace-nowrap hover:underline">Workbooks</Link>
          <Link href="/store/plans" className="inline-flex min-h-11 items-center whitespace-nowrap hover:underline">Plans</Link>
          <Link href="/store/cart" className="inline-flex min-h-11 items-center whitespace-nowrap hover:underline">Cart</Link>
          <Link href="/store/orders" className="inline-flex min-h-11 items-center whitespace-nowrap hover:underline">My Purchases</Link>
        </nav>
      </div>
    </header>
  );
}
