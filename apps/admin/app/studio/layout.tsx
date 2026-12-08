import '@/apps/admin/styles/studio-workspace.css';
import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import StudioNavigation from './StudioNavigation.client';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * Dev Studio — the standalone installable PWA.
 *
 * This layout gives the /studio scope its own install identity: the Dev
 * Studio manifest (its own id, start_url /studio, scope /studio), its own
 * application name and icons, and its own theme. The Dev Studio service
 * worker (/sw-dev-studio.js, scope /studio/) is registered by the root
 * layout's AdminHostedPwaRegistration, which selects the 'dev-studio'
 * application for this subtree — the installed app no longer rides the
 * Admin app's worker, caches, or update cycle. The surface itself is the
 * existing Studio workspace (chat, task list, task execution) behind the
 * same session and the middleware's super_admin/admin role gate.
 */
export const metadata: Metadata = {
  title: {
    default: 'Dev Studio',
    template: '%s | Dev Studio',
  },
  description: 'Elevate Dev Studio: PARIS engineering chat, tasks, and execution.',
  manifest: '/manifest-dev-studio.json',
  applicationName: 'Dev Studio',
  robots: { index: false, follow: false },
  appleWebApp: {
    capable: true,
    title: 'Dev Studio',
    statusBarStyle: 'black-translucent',
  },
  icons: {
    icon: '/install/dev-studio-192.png',
    apple: '/install/dev-studio-192.png',
  },
};

export const viewport: Viewport = {
  themeColor: '#153052',
};

export default function StudioLayout({ children }: { children: ReactNode }) {
  return (
    <section className="flex h-full studio-workspace min-w-0 flex-col overflow-hidden bg-slate-50" aria-label="Dev Studio">
      <StudioNavigation />
      <div className="min-h-0 min-w-0 flex-1 overflow-hidden">{children}</div>
    </section>
  );
}
