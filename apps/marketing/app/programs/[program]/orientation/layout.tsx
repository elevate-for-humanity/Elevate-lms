export const dynamic = 'force-dynamic';

import { createClient } from '@/lib/supabase/server';
import { redirect } from 'next/navigation';
import { getVerifiedUser } from '@/lib/auth/resolve-session';

export default async function OrientationLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ program: string }>;
}) {
  const { program } = await params;
  const supabase = await createClient();
  const verifiedSession = await getVerifiedUser(supabase);
  if (verifiedSession.status === 'verification_unavailable') {
    throw new Error('AUTH_VERIFICATION_UNAVAILABLE');
  }
  const user = verifiedSession.user;

  if (!user) redirect(`/login?redirect=/programs/${program}/orientation`);

  const { data: enrollment } = await supabase
    .from('program_enrollments')
    .select('id, status, orientation_completed_at')
    .eq('user_id', user.id)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (!enrollment) redirect(`/programs/${program}`);

  const validStatuses = ['confirmed', 'paid', 'orientation_complete', 'documents_complete', 'active'];
  if (!validStatuses.includes(enrollment.status)) redirect(`/programs/${program}`);

  if (enrollment.orientation_completed_at) redirect(`/programs/${program}/documents`);

  return <>{children}</>;
}
