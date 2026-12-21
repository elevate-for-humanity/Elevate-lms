import { CloudBudgetNotice } from '@/components/admin/CloudBudgetNotice';
import { AutomaticPhone } from '@/components/communications/AutomaticPhone';
import { DashboardReadingSupport } from '@/components/accessibility/DashboardReadingSupport';
/**
 * Admin application root layout.
 *
 * The authenticated Admin surface owns its navigation and operational UI through\n * the canonical AdminApplicationChrome shared by Dashboard and Studio.
 * Public/marketing support widgets and marketing-style footers must not be
 * mounted here because they compete with the mobile admin navigation layer and
 * expose canned public actions inside a privileged workspace.
 */
import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { Suspense } from 'react';
import './globals.css';
import '../../../styles/contrast-guardrails.css';
import '../../../styles/responsive-guardrails.css';
import { AdminApplicationChrome } from '@/components/admin/AdminApplicationChrome';
import { DEFAULT_NAV } from '@/lib/admin/nav-config';
import { I18nProvider } from '@/lib/i18n/context';
import { AdminHostedPwaRegistration } from '@/components/pwa/AdminHostedPwaRegistration';
import { SupabasePublicConfigScript } from '@/components/supabase/SupabasePublicConfigScript';
import { SupabaseConfigBootstrap } from '@/components/supabase/SupabaseConfigBootstrap';
import { chunkRecoveryBootstrap } from '@/lib/browser/chunk-recovery-bootstrap';

// Phone activation is tied to the current owner and must never be prerendered.
export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: {
    default: 'Elevate Admin',
    template: '%s | Elevate Admin',
  },
  description:
    'Manage Elevate for Humanity programs, courses, students, website content, and operations.',
  manifest: '/manifest-admin.json',
  applicationName: 'Elevate Admin',
  robots: { index: false, follow: false },
  appleWebApp: {
    capable: true,
    title: 'Elevate Admin',
    statusBarStyle: 'black-translucent',
  },
  icons: {
    icon: [
      {
        url: '/favicon.png',
        sizes: '192x192',
        type: 'image/png',
      },
      {
        url: '/favicon.png',
        sizes: '512x512',
        type: 'image/png',
      },
    ],
    apple: [
      {
        url: '/apple-touch-icon.png',
        sizes: '192x192',
        type: 'image/png',
      },
    ],
  },
};

export const viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  interactiveWidget: 'resizes-content',
  themeColor: '#f97316',
};

export default async function AdminGroupLayout({ children }: { children: React.ReactNode }) {
  const requestHeaders = await headers();
  const staffInbox = requestHeaders.get('x-elevate-staff-inbox') === '1';
  // Elevate Mail (/mail) is a separate installed app on this origin: it
  // registers its own service worker and never activates the phone receiver.
  // Middleware marks the app with a purpose header (same pattern as the
  // staff-inbox flag); the layout never branches on the raw pathname.
  const phoneApp = requestHeaders.get('x-elevate-phone-app') === '1';
  const phoneInstall = phoneApp && requestHeaders.get('x-elevate-phone-install') === '1';
  const mailApp = requestHeaders.get('x-elevate-mail-app') === '1';
  // Dev Studio (/studio) is likewise a separate installed app on this
  // origin: it registers its own service worker (AdminHostedPwaRegistration
  // selects it by pathname) and never activates the phone receiver.
  const devStudioApp = requestHeaders.get('x-elevate-dev-studio-app') === '1';
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script
          id="admin-chunk-recovery"
          dangerouslySetInnerHTML={{ __html: chunkRecoveryBootstrap() }}
        />
        <SupabasePublicConfigScript />
      </head>
      <body className="admin-portal efh-contrast">
        <SupabaseConfigBootstrap />
        <Suspense fallback={null}><AdminHostedPwaRegistration /></Suspense>
        <I18nProvider>
          {/* The fallback must never render {children}: the same RSC subtree
              would stream twice (fallback copy + chrome copy), duplicating
              every id in the page — e.g. two #ultimate-course-selector
              elements on /studio/courses — until the swap completes, and
              permanently if a dev-server memory restart drops the swap.
              A skeleton keeps exactly one copy of the page in the DOM. */}
          <Suspense fallback={<main className="min-h-dvh min-w-0" aria-busy="true" />}>
            <DashboardReadingSupport>
              <AdminApplicationChrome navSections={DEFAULT_NAV} staffInbox={staffInbox} notices={<CloudBudgetNotice />}>{children}{phoneInstall ? null : mailApp ? null : devStudioApp ? null : <Suspense fallback={null}><AutomaticPhone admin /></Suspense>}</AdminApplicationChrome>
            </DashboardReadingSupport>
          </Suspense>
        </I18nProvider>
      </body>
    </html>
  );
}
