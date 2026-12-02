import { redirect } from 'next/navigation';

/**
 * Legacy email/bookmark entry point. Status now belongs to the signed-in
 * applicant; absent or expired URL tokens must not encourage a duplicate intake.
 * Do not forward legacy tokens into the authenticated route or login URL.
 */
export default function ApplicationStatusPage() {
  redirect('/lms/apply/status');
}
