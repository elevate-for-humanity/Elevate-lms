import type { Metadata } from 'next';
import { BnplPageClient } from './BnplPageClient';

export const metadata: Metadata = {
  title: 'CPR & First Aid — Full Payment',
  description: 'Complete CPR & First Aid enrollment with full payment through PayPal.',
  robots: { index: false, follow: false },
};

export default function CprBnplPage() {
  return <BnplPageClient />;
}
