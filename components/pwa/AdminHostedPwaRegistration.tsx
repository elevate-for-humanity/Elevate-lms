'use client';

import { usePathname } from 'next/navigation';
import { CanonicalPwaRegistration } from './CanonicalPwaRegistration';

// Root layouts survive client navigation. Select the worker from the current
// route so opening Phone from an already-running Admin app also registers it.
export function AdminHostedPwaRegistration() {
  const pathname = usePathname();
  const application =
    pathname === '/phone' || pathname.startsWith('/phone/')
      ? 'phone'
      : pathname === '/mail' || pathname.startsWith('/mail/')
        ? 'mail'
        : pathname === '/studio' || pathname.startsWith('/studio/')
          ? 'dev-studio'
          : 'admin';
  return <CanonicalPwaRegistration application={application} />;
}
