import type { Metadata } from 'next';
import { redirect } from 'next/navigation';

export const metadata: Metadata = {
  title: 'Application Received',
  description:
    'Your program holder application has been received. Check your email for next steps.',
  robots: { index: false, follow: false },
};

// Retired: this page used to claim an account and password setup link had
// been created, which the program holder flow never does (access is issued
// only after approval). The canonical confirmation page states what
// actually happened, so every confirmation lands there.
export default function ProgramHolderConfirmationPage() {
  redirect('/apply/confirmation');
}
