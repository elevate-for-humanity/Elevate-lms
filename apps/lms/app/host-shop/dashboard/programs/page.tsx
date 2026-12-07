import HostShopCourses from '@/components/host-shop/HostShopCourses';
import Link from 'next/link';
import { AlertTriangle, BookOpen, CheckCircle2, Users } from 'lucide-react';
import { resolveHostShopAdminPreview } from '@/lib/admin/host-shop-preview';
import { requireRole } from '@/lib/auth/require-role';
import { getHostShopBoard } from '@/lib/partner/board';
import { HOST_SHOP_ROLES } from '@/lib/rbac/role-matrix';
import { hostShopStudentPrograms } from '@/lib/partners/host-shop-student-links';
import { getBeautyApprenticeshipConfig } from '@/lib/apprenticeship/beauty-program-config';

export const dynamic = 'force-dynamic';
export const metadata = {
  title: 'Programs & Standards | Host Shop Portal',
  description:
    'View the canonical occupation and registered-program status assigned to this Host Shop.',
  robots: { index: false, follow: false },
};

export default async function HostShopProgramsPage() {
  const preview = await resolveHostShopAdminPreview();
  const { user } = preview ? { user: { id: preview.actorId } } : await requireRole(HOST_SHOP_ROLES);
  const board = await getHostShopBoard(user.id);
  const configured = board.unconfiguredPrograms.length === 0;
  const timeBased = board.timeBasedPrograms.length > 0;
  const hybrid = board.hybridPrograms.length > 0;
  const assignedSyllabi = hostShopStudentPrograms(board.partner ?? {})
    .map(getBeautyApprenticeshipConfig)
    .filter((syllabus) => syllabus !== null);

  return (
    <main className="mx-auto max-w-5xl px-4 py-8 sm:px-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-black uppercase tracking-[0.14em] text-brand-blue-700">
            {board.partner?.name || 'Host Shop'}
          </p>
          <h1 className="mt-2 text-3xl font-black text-slate-950">Programs & Standards</h1>
          <p className="mt-2 text-slate-600">
            Only programs assigned to this Host Shop are shown. The former all-program fallback has
            been removed.
          </p>
        </div>
        <Link
          href="/host-shop/dashboard"
          className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-bold text-slate-800"
        >
          Back to dashboard
        </Link>
      </div>

      <HostShopCourses userId={user.id} />

      <section
        className={`mt-6 rounded-3xl border p-7 ${configured ? 'border-green-200 bg-green-50' : 'border-amber-300 bg-amber-50'}`}
      >
        {configured ? (
          <CheckCircle2 className="h-8 w-8 text-green-700" />
        ) : (
          <AlertTriangle className="h-8 w-8 text-amber-800" />
        )}
        <h2 className="mt-4 text-2xl font-black text-slate-950">{board.tradeInfo.label}</h2>
        <p className="mt-2 leading-7 text-slate-700">
          {configured
            ? hybrid
              ? 'Hair Stylist / Cosmetologist is registered as RAPIDS 0096HY V1 using a 2,000–2,500-hour hybrid term with 154 RTI hours and a 500-hour probationary period.'
              : timeBased
                ? `The ${Number(board.timeBasedPrograms[0]?.hours || 0).toLocaleString()}-hour time-based apprenticeship target is active. Approved Host Shop OJL entries feed progress automatically.`
                : `${board.registeredPrograms.length} active registered occupation standard${board.registeredPrograms.length === 1 ? '' : 's'} available for regulated progress.`
            : 'No active approved registered-program standard is configured for the assigned occupation. Competency, RTI, wage-milestone, and regulated completion credit remain blocked.'}
        </p>
      </section>

      <div className="mt-6 grid gap-4 sm:grid-cols-2">
        <section className="rounded-2xl border border-slate-200 bg-white p-5">
          <BookOpen className="h-5 w-5 text-brand-blue-700" />
          <p className="mt-3 text-sm font-bold uppercase tracking-wide text-slate-500">
            Canonical program
          </p>
          <p className="mt-1 text-xl font-black text-slate-950">
            {board.programType || 'Not assigned'}
          </p>
        </section>
        <section className="rounded-2xl border border-slate-200 bg-white p-5">
          <Users className="h-5 w-5 text-brand-green-700" />
          <p className="mt-3 text-sm font-bold uppercase tracking-wide text-slate-500">
            Active placements
          </p>
          <p className="mt-1 text-xl font-black text-slate-950">{board.apprentices.length}</p>
        </section>
      </div>

      <section className="mt-6 rounded-2xl border border-slate-200 bg-white p-5">
        <h2 className="text-xl font-black text-slate-950">
          Assigned occupation syllabi and Appendix A
        </h2>
        <div className="mt-4 grid gap-3">
          {board.apprentices.map((apprentice) => {
            const config = getBeautyApprenticeshipConfig(apprentice.program_slug || '');
            return (
              <article
                key={apprentice.id}
                className="flex flex-col gap-3 rounded-xl border border-slate-200 p-4 sm:flex-row sm:items-center sm:justify-between"
              >
                <div>
                  <h3 className="font-black text-slate-950">{apprentice.name}</h3>
                  <p className="text-sm font-medium text-slate-600">
                    {config?.label || apprentice.program_slug || 'Apprenticeship'} ·{' '}
                    {apprentice.tradeInfo.progressModel === 'hybrid'
                      ? `RAPIDS ${apprentice.tradeInfo.rapidsCode} · 2,000–2,500-hour hybrid term · ${apprentice.tradeInfo.rtiHours ?? 154} RTI`
                      : apprentice.tradeInfo.registered
                        ? `Appendix A ${apprentice.tradeInfo.rapidsCode}`
                        : apprentice.tradeInfo.progressModel === 'time_based'
                        ? `${Number(apprentice.tradeInfo.hours || 0).toLocaleString()}-hour time-based progress`
                        : 'approved standard pending configuration'}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {config ? (
                    <a
                      href={config.syllabusHref}
                      target="_blank"
                      rel="noreferrer"
                      className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-bold"
                    >
                      Open syllabus
                    </a>
                  ) : null}
                  <Link
                    href="/host-shop/dashboard/apprentices"
                    className="rounded-lg bg-slate-950 px-3 py-2 text-sm font-bold text-white"
                  >
                    View progress
                  </Link>
                </div>
              </article>
            );
          })}
          {!board.apprentices.length ? (
            <p className="rounded-xl bg-slate-50 p-4 text-sm font-medium text-slate-600">
              {board.placementsState === 'error'
                ? 'Apprentice placements could not be loaded right now. Reload to retry; if this continues, contact Elevate.'
                : board.placementsState === 'no-shop-linked'
                  ? 'No shop location is linked to your account yet, so placements cannot be shown. Contact Elevate to link your shop.'
                  : assignedSyllabi.length ? assignedSyllabi.map(syllabus => (
                <Link key={syllabus.syllabusHref} href={syllabus.syllabusHref} className="block font-bold text-brand-blue-800 underline">
                  Open the {syllabus.label} syllabus
                </Link>
              )) : 'No syllabus is linked for the assigned occupation.'}
              <span className="mt-2 block">Student progress appears when an apprentice is assigned.</span>
            </p>
          ) : null}
        </div>
      </section>
    </main>
  );
}
