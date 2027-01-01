import { headers } from 'next/headers';
import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { PhoneAppShell } from '@/components/communications/PhoneAppShell';

// The /phone subtree is served on two origins: as the standalone Elevate
// Phone app at phone.elevateforhumanity.org (through the PBX gateway) and
// as the phone configuration surface inside Admin. There is only ONE
// installable Elevate Phone app — the standalone origin. Middleware marks
// gateway-proxied requests with the internal x-elevate-phone-standalone
// header, and only those requests receive the app identity below
// (manifest, applicationName, appleWebApp). On the Admin origin this
// subtree is settings only, so the browser can never install a second
// Elevate Phone app from it. The pages, shell and worker scope are the
// same on both origins: one system, one workspace, two surfaces.
export async function generateMetadata(): Promise<Metadata> {
  const standalone = (await headers()).get('x-elevate-phone-standalone') === 'true';
  if (!standalone) {
    return {
      title: { default: 'Phone Settings', template: '%s | Elevate Admin' },
      description:
        'Configure the one Elevate phone system: numbers, extensions, routing, voicemail and PARIS. The Elevate Phone app itself lives at phone.elevateforhumanity.org.',
      icons: { icon: '/icon-phone-192.png', apple: '/icon-phone-192.png' },
      robots: { index: false, follow: false },
    };
  }
  return {
    title: { default: 'Elevate Phone', template: '%s | Elevate Phone' },
    applicationName: 'Elevate Phone',
    description: 'Elevate for Humanity calls, voicemail, texts and video meetings.',
    manifest: '/manifest-phone.json',
    icons: { icon: '/icon-phone-192.png', apple: '/icon-phone-192.png' },
    appleWebApp: { capable: true, title: 'Elevate Phone', statusBarStyle: 'default' },
  };
}

export const viewport: Viewport = { themeColor: '#153052' };

export default async function PhoneLayout({ children }: { children: ReactNode }) {
  if ((await headers()).get('x-elevate-staff-inbox') === '1') return children;
  return <PhoneAppShell>{children}</PhoneAppShell>;
}
