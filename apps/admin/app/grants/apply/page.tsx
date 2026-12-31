import type { Metadata } from 'next';
import { requireRole } from '@/lib/auth/require-role';
import PageClient from './PageClient';

export const metadata: Metadata = { title: 'Grant Application Assistant | Elevate Admin' };
export const dynamic = 'force-dynamic';

/**
 * The grant application assistant (SAEF form schema with field-matching
 * suggestions) existed only as PageClient.tsx with no page beside it, so the
 * /grants/apply route never existed. This page mounts it.
 */
export default async function GrantApplyPage() {
  await requireRole(['admin', 'staff']);
  return (
    <main className="mx-auto max-w-5xl px-4 py-8">
      <h1 className="text-2xl font-bold text-slate-900">Grant application assistant</h1>
      <p className="mt-1 text-sm text-slate-600">
        Draft a grant application with suggested answers matched from Elevate&apos;s records, then
        submit through the funder&apos;s own form.
      </p>
      <div className="mt-6">
        <PageClient />
      </div>
    </main>
  );
}
