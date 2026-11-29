import { headers } from 'next/headers';
import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { PhoneAppShell } from '@/components/communications/PhoneAppShell';
import { PushRegistration } from '@/components/notifications/PushRegistration';

// The /phone subtree is the Elevate Phone app: its own manifest, its own
// service worker (scope /phone/), and its own install identity, separate
// from the Admin PWA. Opening the installed app lands on the dial pad with
// calls, voicemail, texts and video one tap away.
export const metadata: Metadata = {
  title: { default: 'Elevate Phone', template: '%s | Elevate Phone' },
  applicationName: 'Elevate Phone',
  description: 'Elevate for Humanity calls, voicemail, texts and video meetings.',
  manifest: '/manifest-phone.json',
  icons: { icon: '/icon-phone-192.png', apple: '/icon-phone-192.png' },
  appleWebApp: { capable: true, title: 'Elevate Phone', statusBarStyle: 'default' },
};

export const viewport: Viewport = { themeColor: '#153052' };

export default async function PhoneLayout({ children }: { children: ReactNode }) {
  if ((await headers()).get('x-elevate-staff-inbox') === '1') return children;
  return (
    <PhoneAppShell>
      <PushRegistration />
      {children}
    </PhoneAppShell>
  );
}
