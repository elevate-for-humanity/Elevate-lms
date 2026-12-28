import type { Metadata } from 'next';
import { requireRole } from '@/lib/auth/require-role';
import InvictaAccessCounterClient from './InvictaAccessCounterClient';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const metadata: Metadata = {
  title: 'Invicta Access Counter | Elevate Admin',
  robots: { index: false, follow: false },
};

export default async function StudioInvictaAccessCounterPage() {
  await requireRole(['super_admin', 'admin']);
  return (
    <main className="p-4 lg:p-6">
      <InvictaAccessCounterClient />
    </main>
  );
}
