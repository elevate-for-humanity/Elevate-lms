'use client';

import { usePathname } from 'next/navigation';
import { isInvictaPlayPath } from '@/lib/invicta/play-distribution';
import { MarketingPwaRegistration } from './MarketingPwaRegistration';
import { PwaInstallBanner } from './PwaInstallBanner';

export function MarketingPwaClient() {
  const pathname=usePathname()||'';
  return (
    <>
      <MarketingPwaRegistration />
      {!isInvictaPlayPath(pathname)&&<PwaInstallBanner />}
    </>
  );
}
