import { redirect } from 'next/navigation';
import Link from 'next/link';
import { createClient } from '@/lib/supabase/server';
import AITeamConsole from '@/components/platform/AITeamConsole';
import ParisChat from '@/components/paris/ParisChat';
import { getVerifiedUser } from '@/lib/auth/resolve-session';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'AI Team | Account', robots: { index: false, follow: false } };

export default async function AITeamPage({
  searchParams,
}: {
  searchParams: Promise<{ view?: string | string[] }>;
}) {
  const workspace = (await searchParams).view === 'workspace';
  const supabase = await createClient();
  const verifiedSession = await getVerifiedUser(supabase);
  if (verifiedSession.status === 'verification_unavailable') {
    throw new Error('AUTH_VERIFICATION_UNAVAILABLE');
  }
  const user = verifiedSession.user;
  if (!user) {
    const path = workspace ? '/account/ai-team?view=workspace' : '/account/ai-team';
    redirect('/login?redirect=' + encodeURIComponent(path));
  }

  return (
    <main className="min-h-screen bg-slate-50 px-4 py-8">
      {workspace ? (
        <div className="mx-auto max-w-3xl">
          <Link href="/account/ai-team" className="text-sm font-semibold text-brand-blue-700 underline">
            Back to AI Team
          </Link>
          <h1 className="my-4 text-2xl font-bold text-slate-950">My PARIS workspace</h1>
          <ParisChat key={user.id} surface="portal" portalRole="Account" subjectId={user.id}
            workspaceConversationId="personal-workspace-v1" showHeader={false}
            className="flex h-[72dvh] min-h-96 flex-col rounded-xl border border-slate-200 bg-white" />
        </div>
      ) : (
        <div className="mx-auto max-w-6xl"><AITeamConsole unified title="PARIS" /></div>
      )}
    </main>
  );
}
