import Link from 'next/link';
import { requireStaffPortalAccess } from '@/lib/staff-portal/access';

export const dynamic = 'force-dynamic';

export default async function MessagesPage() {
  await requireStaffPortalAccess();
  return <main className="mx-auto max-w-5xl p-6">
    <Link className="underline" href="/staff-portal/dashboard">Staff dashboard</Link>
    <h1 className="my-4 text-2xl font-bold">Messages</h1>
    <p>Use the Communications Hub for your actual inbox and delivery history.</p>
    <ul className="my-4 space-y-3">
      <li><Link className="underline" href="/phone/email">Open Elevate email</Link></li>
      <li><Link className="underline" href="/phone/inbox">Open calls and voicemail inbox</Link></li>
      <li><Link className="underline" href="/phone/texts">Open text messages</Link></li>
    </ul>
    <p>This page does not assert unread counts, delivery, replies or hour approvals.</p>
  </main>;
}
