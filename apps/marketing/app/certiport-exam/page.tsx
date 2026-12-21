import { redirect } from 'next/navigation';

export const metadata = { robots: { index: false, follow: false } };

// The testing center owns exam availability, pricing, slot selection and payment.
export default function CertiportExamPage() {
  redirect('/testing?provider=certiport#booking');
}
