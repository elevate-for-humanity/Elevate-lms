import { redirect } from 'next/navigation';

export const metadata = { title: 'License order status', robots: { index: false, follow: false } };

export default function Page() {
  redirect('/store/orders');
}
