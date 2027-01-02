import { requireRole } from '@/lib/auth/require-role';
import { WioaEtplProgramHubClient } from '@/components/admin/compliance/WioaEtplProgramHubClient';
import type { Metadata } from 'next';
import Link from 'next/link';

export const dynamic = 'force-dynamic';

type Props = { params: Promise<{ programId: string }> };

export const metadata: Metadata = {
  title: 'Program — WIOA compliance | Admin',
  robots: { index: false, follow: false },
};

/** Auth on server; all program/form data loads via /api/admin/compliance/wioa-etpl/[programId]. */
export default async function WioaEtplProgramHubPage({ params }: Props) {
  await requireRole(['admin', 'staff']);
  const { programId } = await params;

  return (
    <div className="min-h-screen bg-slate-50">
      <div className="mx-auto flex max-w-6xl flex-wrap gap-3 px-4 pt-6">
        <Link
          href={`/compliance/wioa-etpl/${programId}/initial-eligibility-aggregate-performance`}
          className="inline-flex items-center rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
        >
          Initial Eligibility Aggregate Performance
        </Link>
        <Link
          href={`/compliance/wioa-etpl/${programId}/section-188-equal-opportunity-checklist`}
          className="inline-flex items-center rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
        >
          Section 188 Equal Opportunity Checklist
        </Link>
      </div>
      <WioaEtplProgramHubClient programId={programId} />
    </div>
  );
}
