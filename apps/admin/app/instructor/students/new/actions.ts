'use server';

import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { getVerifiedUser } from '@/lib/auth/resolve-session';

export async function enrollStudentAction(formData: FormData) {
  const supabase = await createClient();
  const verifiedSession = await getVerifiedUser(supabase);
  const user = verifiedSession.user;

  const email = (formData.get('email') as string)?.trim();
  const full_name = (formData.get('full_name') as string)?.trim();
  const program_id = (formData.get('program_id') as string)?.trim() || null;
  const phone = (formData.get('phone') as string)?.trim() || null;
  const notes = (formData.get('notes') as string)?.trim() || null;

  if (!email || !full_name) return;

  // The form's select carries a course id; leads.program_interest is a
  // human-readable interest label, so resolve the course title first.
  // Storing the raw course UUID here corrupted CRM interest reporting.
  let programInterest: string | null = null;
  if (program_id) {
    const { data: course } = await supabase
      .from('lms_courses')
      .select('title')
      .eq('id', program_id)
      .maybeSingle();
    programInterest = (course as { title?: string } | null)?.title ?? null;
  }

  // Create a lead record so admissions can follow up; the student appears
  // under Instructor > Students only once enrollment is complete.
  await supabase.from('leads').insert({
    first_name: full_name.split(' ')[0] ?? full_name,
    last_name: full_name.split(' ').slice(1).join(' ') || '',
    email,
    phone,
    program_interest: programInterest,
    source: 'instructor',
    notes,
    status: 'new',
  });

  redirect('/instructor/students');
}
