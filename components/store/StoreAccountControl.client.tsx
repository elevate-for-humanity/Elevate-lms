'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { storeSignInHref } from '@/lib/store/sign-in-return.mjs';
import { createClient } from '@/lib/supabase/client';

/**
 * Store header account control. The header chrome must stay synchronous and
 * prerenderable (the packaged-page contract renders it statically), so the
 * server/first paint is the signed-out Sign In link; once mounted, the
 * browser session is checked and a signed-in buyer sees their account and a
 * Sign Out action instead — the fix for "header shows Sign In after
 * sign-in" — without making the header an async server component.
 */
export default function StoreAccountControl() {
  const [email, setEmail] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    let client: ReturnType<typeof createClient>;
    try {
      client = createClient();
    } catch {
      // createBrowserClient throws when the Supabase public configuration is
      // unavailable. The session check is best-effort by design, so the
      // signed-out rendering stands instead of the throw crashing the header.
      return;
    }
    client
      .auth.getUser()
      .then(({ data, error }) => {
        if (active && !error && data.user) setEmail(data.user.email ?? 'My account');
      })
      .catch(() => {
        /* session check is best-effort; signed-out rendering stands */
      });
    return () => {
      active = false;
    };
  }, []);

  if (email) {
    return (
      <span className="inline-flex min-h-11 items-center gap-3 whitespace-nowrap px-2 text-sm font-semibold text-slate-800">
        <Link href="/store/orders" className="hover:underline">
          {email}
        </Link>
        <form method="post" action="/api/auth/signout" className="inline-flex">
          <button type="submit" className="min-h-11 font-semibold text-slate-800 hover:underline">
            Sign Out
          </button>
        </form>
      </span>
    );
  }

  return (
    <Link href={storeSignInHref('/store')} className="inline-flex min-h-11 items-center whitespace-nowrap rounded-md px-2 text-sm font-semibold text-slate-800 hover:bg-slate-50">
      Sign In
    </Link>
  );
}
