'use server';

import { redirect } from 'next/navigation';
import { getAuthorizedAdminDataClient } from '@/lib/admin/authorized-data-client';
import { requireRole } from '@/lib/auth/require-role';

export async function createEmployeeAction(formData: FormData) {
  const auth = await requireRole(['admin']);
  const supabase = await getAuthorizedAdminDataClient(auth);

  const first_name = (formData.get('first_name') as string)?.trim();
  const last_name = (formData.get('last_name') as string)?.trim();
  const email = (formData.get('email') as string)?.trim();
  const department_id = String(formData.get('department_id') ?? '').trim() || null;
  const job_title = String(formData.get('job_title') ?? '').trim() || null;
  const hire_date = (formData.get('hire_date') as string) || new Date().toISOString().slice(0, 10);

  if (!first_name || !last_name || !email) throw new Error('First name, last name and email are required.');
  if (department_id) {
    const { data, error } = await supabase.from('departments').select('id').eq('id', department_id).maybeSingle();
    if (error || !data) throw new Error('Select an existing department.');
  }

  const { error } = await supabase.from('employees').insert({
    first_name,
    last_name,
    email,
    department_id,
    job_title,
    hire_date,
    employment_status: 'active',
    status: 'active',
  });

  if (error) throw new Error('Employee record could not be saved.');
  redirect('/hr/employees');
}
