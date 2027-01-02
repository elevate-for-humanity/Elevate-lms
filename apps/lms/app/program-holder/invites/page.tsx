import type { Metadata } from 'next';
import HolderInvitesClient from './HolderInvitesClient';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Team Invites',
  description: 'Invite people into your organization.',
};

export default function ProgramHolderInvitesPage() {
  return (
    <div className="mx-auto w-full max-w-3xl space-y-4 p-4 sm:p-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-950">Team Invites</h1>
        <p className="mt-1 text-sm text-slate-600">
          Invite people into your organization by email. They get a link, sign in, and join with
          the role you choose. You can only invite into your own organization, and only at or
          below your own role.
        </p>
      </div>
      <HolderInvitesClient />
    </div>
  );
}
