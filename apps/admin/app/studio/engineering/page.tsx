import type { Metadata } from 'next';
import ParisRepairPanel from '@/components/studio/ParisRepairPanel';
import { requireRole } from '@/lib/auth/require-role';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const metadata: Metadata = {
  title: 'Engineering | Dev Studio',
  robots: { index: false, follow: false },
};

/**
 * Engineering — the first-class Dev Studio surface for PARIS code
 * repairs (Dec 28, 2026). Before this page the repair intake existed
 * only at the bottom of DeployPanel (dashboard deferred panel / Course
 * Builder → Deploy, inside a ~180px strip). This page hosts the SAME
 * ParisRepairPanel — same POST /api/admin/dev-studio/engineering
 * route, same Idempotency-Key behaviour, same enqueueParisRepair
 * intake with its governance 'intake' event. No second intake.
 */
export default async function StudioEngineeringPage() {
  await requireRole(['super_admin', 'admin']);
  return (
    <main className="h-full overflow-y-auto bg-[#1e1e1e] p-4 lg:p-6" aria-label="Engineering">
      <div className="mx-auto w-full max-w-4xl">
        <h1 className="text-xl font-bold text-white">Engineering</h1>
        <p className="mt-2 text-sm leading-relaxed text-gray-300">
          File a code repair for PARIS and follow its execution and release status. Repairs are
          saved to the durable PARIS queue the moment you send them — filing never depends on the
          AI chat engine being available.
        </p>
        <ParisRepairPanel />
      </div>
    </main>
  );
}
