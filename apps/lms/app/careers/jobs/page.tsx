import type { Metadata } from 'next';
import { redirect } from 'next/navigation';

export const metadata: Metadata = { title: 'Jobs | Elevate for Humanity' };

// Real openings are job_postings rows on the learner job board; this legacy
// route previously listed invented vacancies with a dead Apply button.
export default function CareersJobsPage() {
  redirect('/lms/jobs');
}
