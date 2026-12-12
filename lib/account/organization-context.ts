import { createClient } from '@/lib/supabase/server';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { redirect } from 'next/navigation';

export async function getAccountOrganizationId(): Promise<string | null> {
  const supabase = await createClient();
  const session = await getVerifiedUser(supabase);
  const user = session.user;
  if (!user) return null;

  const { data: profile } = await supabase
    .from('profiles')
    .select('tenant_id')
    .eq('id', user.id)
    .maybeSingle();

  return profile?.tenant_id ?? null;
}

export async function requireAccountOrganizationId(): Promise<string> {
  const orgId = await getAccountOrganizationId();
  if (!orgId) {
    redirect('/store/trial?redirect=/account/plan');
  }
  return orgId;
}
