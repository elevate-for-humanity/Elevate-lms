import type { Metadata } from 'next';
import { requireRole } from '@/lib/auth/require-role';
import InvictaCrmClient from './InvictaCrmClient';
import ExecutionStopPanel from './ExecutionStopPanel';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const metadata: Metadata = {
  title: 'Invicta CRM | Elevate Admin',
  robots: { index: false, follow: false },
};

export default async function StudioInvictaCrmPage() {
  await requireRole(['super_admin', 'admin']);
  return (
    <main className="p-4 lg:p-6">
      <ExecutionStopPanel />
      <InvictaCrmClient />
    </main>
  );
}
