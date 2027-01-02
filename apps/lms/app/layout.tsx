import { DashboardReadingSupport } from '@/components/accessibility/DashboardReadingSupport';
import { CommunicationTodos } from '@/components/communications/CommunicationTodos';
// Production recovery deploy marker: 2026-08-13.
import { Suspense } from 'react';
import { AutomaticPhone } from '@/components/communications/AutomaticPhone';
import type { Metadata } from 'next';
import './globals.css';
import './layout.css';
import '../../../styles/contrast-guardrails.css';
import '../../../styles/responsive-guardrails.css';
import { LmsPwaRegistration } from '@/components/pwa/LmsPwaRegistration';
import { PwaInstallBanner } from '@/components/pwa/PwaInstallBanner';
import { SupabasePublicConfigScript } from '@/components/supabase/SupabasePublicConfigScript';
import { SupabaseConfigBootstrap } from '@/components/supabase/SupabaseConfigBootstrap';
import { ClientProviders } from '@/components/ClientProviders';
import { chunkRecoveryBootstrap } from '@/lib/browser/chunk-recovery-bootstrap';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: { default: 'Elevate LMS', template: '%s | Elevate LMS' },
  description: 'Learning management system for vocational education',
  metadataBase: new URL('https://app.elevateforhumanity.org'),
  manifest: '/manifest-lms.json',
  // Same Elevate logo icon set as the marketing and admin layouts (owner
  // order, Dec 28, 2026: the favicon on every surface is the Elevate logo).
  // The LMS previously declared no icons at all, so LMS tabs fell back to
  // whatever the browser could guess.
  icons: {
    icon: [{ url: '/favicon.png', type: 'image/png', sizes: '192x192' }],
    shortcut: [{ url: '/favicon.png', type: 'image/png', sizes: '192x192' }],
    apple: [{ url: '/apple-touch-icon.png', type: 'image/png', sizes: '180x180' }],
  },
  applicationName: 'Elevate LMS',
  robots: { index: false, follow: false },
  appleWebApp: {
    capable: true,
    title: 'Elevate LMS',
    statusBarStyle: 'black-translucent',
  },
};

export const viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  interactiveWidget: 'resizes-content',
  themeColor: '#1E3A5F',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <head>
        <script
          id="lms-chunk-recovery"
          dangerouslySetInnerHTML={{ __html: chunkRecoveryBootstrap() }}
        />
        <SupabasePublicConfigScript />
      </head>
      <body className="lms-portal efh-contrast">
        <SupabaseConfigBootstrap />
        <DashboardReadingSupport>
          <CommunicationTodos useLmsInbox />
          <LmsPwaRegistration />
          <ClientProviders>{children}<Suspense fallback={null}><AutomaticPhone /></Suspense></ClientProviders>
          <PwaInstallBanner
            message="Install the Elevate dashboard for quick access to your courses, hours, messages, and documents."
            storageKey="lms-pwa-phone-install-banner-v1"
          />
        </DashboardReadingSupport>
      </body>
    </html>
  );
}
