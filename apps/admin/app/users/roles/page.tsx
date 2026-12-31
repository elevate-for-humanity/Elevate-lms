import type { Metadata } from 'next';
import { requireRole } from '@/lib/auth/require-role';
import RolesManagerClient from './RolesManagerClient';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  robots: { index: false },
  title: 'Role Definitions | Admin',
};

export default async function RolesManagerPage() {
  await requireRole(['admin', 'super_admin']);
  return <RolesManagerClient />;
}
