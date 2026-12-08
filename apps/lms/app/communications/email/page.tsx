import { resolveAssignedLearnerHome } from '@/lib/portal/assigned-learner-home';
import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { EmailWorkspace } from '@/components/communications/EmailWorkspace';
import { PlatformShell } from '@/components/platform/PlatformShell';
import { requireAdminClient } from '@/lib/supabase/admin';
import { resolvePortalPreviewSubject } from '@/lib/admin/portal-preview';
import { normalizeRole } from '@/lib/rbac/role-matrix';
import { ROLE_DISPLAY_NAMES, type UserRole } from '@/lib/navigation/navigation-config';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
export const dynamic = 'force-dynamic';
export default async function InterofficeEmail({
  searchParams,
}: {
  searchParams: Promise<{ to?: string; subject?: string; threadId?: string; mailboxId?: string }>;
}) {
  const params = await searchParams;
  const initialRecipient =
    typeof params.to === 'string' && /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(params.to)
      ? params.to.slice(0, 254)
      : undefined;
  const db = await createClient();
  const verifiedSession = await getVerifiedUser(db);
  const user = verifiedSession.user;
  const admin = await requireAdminClient();
  const subject = await resolvePortalPreviewSubject(admin, user?.id);
  if (!subject.userId) redirect('/login?redirect=%2Fcommunications%2Femail');
  const { data: profile, error } = await admin
    .from('profiles')
    .select('email,full_name,role,avatar_url')
    .eq('id', subject.userId)
    .maybeSingle();
  if (error || !profile) throw new Error('Email account profile could not be loaded.');
  const role =
    normalizeRole(profile.role) ||
    (Object.hasOwn(ROLE_DISPLAY_NAMES, profile.role) ? (profile.role as UserRole) : null);
  if (!role) throw new Error('Email account role could not be resolved.');
  const assignedHome = ['student', 'learner'].includes(role)
    ? await resolveAssignedLearnerHome(admin, subject.userId)
    : null;
  const shellRole = assignedHome?.startsWith('/apprentice') ? 'apprentice' : role;
  return (
    <PlatformShell
      user={{
        id: subject.userId,
        email: profile.email || '',
        full_name: profile.full_name || undefined,
        avatar_url: profile.avatar_url || undefined,
      }}
      role={shellRole}
    >
      <main className="space-y-3 p-4">
        {['student', 'learner', 'apprentice'].includes(shellRole) && (
          <details className="rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-700">
            <summary className="cursor-pointer font-bold">How to use your Inbox</summary>
            <p className="mt-2">Open a message and choose Reply. To start a conversation, choose Compose and select your assigned instructor or Elevate support from the contact list.</p>
          </details>
        )}
        <EmailWorkspace
          guideHref="/communications/email/help"
          initialThreadId={typeof params.threadId === 'string' ? params.threadId : undefined}
          roleLabel="account holder"
          initialMailboxId={typeof params.mailboxId === 'string' && /^[0-9a-f-]{36}$/i.test(params.mailboxId) ? params.mailboxId : undefined}
          initialRecipient={initialRecipient}
          initialSubject={typeof params.subject === 'string' ? params.subject.slice(0, 200) : ''}
        />
      </main>
    </PlatformShell>
  );
}
