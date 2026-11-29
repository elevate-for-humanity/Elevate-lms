import type { Metadata } from 'next';
import { EmailWorkspace } from '@/components/communications/EmailWorkspace';

// The owning learner/apprentice layout retains its authentication, enrollment
// and role checks. Reuse the canonical inbox and its server-authorized API;
// the scoped route keeps the installed app's email shortcut inside its scope.
export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Interoffice Email',
  robots: { index: false, follow: false },
};

export default function PortalEmailPage() {
  return (
    <main className="space-y-4 p-4 sm:p-6">
      <h1 className="text-2xl font-bold text-slate-950">Interoffice Email</h1>
      <EmailWorkspace guideHref="/communications/email/help" />
    </main>
  );
}
