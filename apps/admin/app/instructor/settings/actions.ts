'use server';

import { revalidatePath } from 'next/cache';
import { createClient } from '@/lib/supabase/server';
import { redirect } from 'next/navigation';
import { getVerifiedUser } from '@/lib/auth/resolve-session';

export async function updateInstructorProfile(formData: FormData) {
  const supabase = await createClient();
  const verifiedSession = await getVerifiedUser(supabase);
  const user = verifiedSession.user;

  const full_name = (formData.get('full_name') as string)?.trim() || null;
  const title = (formData.get('title') as string)?.trim() || null;
  const phone = (formData.get('phone') as string)?.trim() || null;
  const bio = (formData.get('bio') as string)?.trim() || null;

  await supabase
    .from('profiles')
    .update({
      full_name,
      title,
      phone,
      bio,
      updated_at: new Date().toISOString(),
    })
    .eq('id', user.id);

  revalidatePath('/instructor/settings');
}
