import { redirect } from 'next/navigation';

export const metadata = { title: 'Choose a subscription', robots: { index: false, follow: false } };

export default function Page() {
  redirect('/store/plans');
}
