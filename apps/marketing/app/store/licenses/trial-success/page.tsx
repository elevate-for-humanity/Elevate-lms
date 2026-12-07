import { redirect } from 'next/navigation';

export const metadata = { title: 'Trial status', robots: { index: false, follow: false } };

export default function Page() {
  redirect('/store/subscription-success');
}
