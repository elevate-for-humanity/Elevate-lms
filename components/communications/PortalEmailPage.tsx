import type { Metadata } from 'next';
import { EmailWorkspace } from './EmailWorkspace';

export const portalEmailMetadata: Metadata = {
  title: 'Interoffice Email',
  robots: { index: false, follow: false },
};

// Owning portal layouts retain their authentication, enrollment and role
// checks. The inbox API independently authorizes the current user's mailbox.
export function PortalEmailPage() {
  return (
    <main className="space-y-4 p-4 sm:p-6">
      <h1 className="text-2xl font-bold text-slate-950">Interoffice Email</h1>
      <EmailWorkspace guideHref="/communications/email/help" />
    </main>
  );
}
