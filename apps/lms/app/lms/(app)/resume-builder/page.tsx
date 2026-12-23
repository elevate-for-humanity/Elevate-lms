import { careerReadContext } from '@/lib/career/read-context';
import type { ComponentProps } from 'react';
import { ResumeBuilderPage } from './ResumeBuilderPage';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Resume Builder', robots: { index: false, follow: false } };

export default async function Page() {
  const { userId, db, previewing } = await careerReadContext();
  const { data: saved, error } = await db
    .from('resumes')
    .select('resume_data')
    .eq('user_id', userId)
    .order('updated_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error('Your saved resume could not be loaded. Please try again.');
  const initialData =
    saved?.resume_data && typeof saved.resume_data === 'object' && !Array.isArray(saved.resume_data)
      ? (saved.resume_data as ComponentProps<typeof ResumeBuilderPage>['initialData'])
      : {}; // An empty server read is complete; do not start a second client draft load.
  return <ResumeBuilderPage initialData={initialData} readOnly={previewing} />;
}
