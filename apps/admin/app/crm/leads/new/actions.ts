'use server';

import { redirect } from 'next/navigation';
import { requireRole } from '@/lib/auth/require-role';
import { getAuthorizedAdminDataClient } from '@/lib/admin/authorized-data-client';

export async function createLeadAction(formData: FormData) {
  const auth = await requireRole(['admin', 'staff']);
  const supabase = await getAuthorizedAdminDataClient(auth);

  const first_name = (formData.get('first_name') as string)?.trim();
  const last_name = (formData.get('last_name') as string)?.trim();
  const email = (formData.get('email') as string)?.trim();
  const phone = (formData.get('phone') as string)?.trim() || null;
  const program_interest = (formData.get('program_interest') as string)?.trim() || null;
  const source = (formData.get('source') as string) || 'manual';
  const notes = (formData.get('notes') as string)?.trim() || null;

  if (!first_name || !last_name || !email) return;

  const { error } = await supabase.from('leads').insert({
    first_name,
    last_name,
    email,
    phone,
    program_interest,
    source,
    notes,
    status: 'new',
  });

  if (error) throw new Error('The lead could not be saved.');
  redirect('/crm/leads');
}
