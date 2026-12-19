import { ProgramHolderHandbookSignature } from '@/components/program-holder/ProgramHolderHandbookSignature';
import { ACHIEVE_HOLDER_ID } from '@/lib/program-holder/achieve-holder';
import { PartnerStandards } from '@/components/program-holder/PartnerStandards';
import Link from 'next/link';
import { requireProgramHolder } from '@/lib/auth/require-program-holder';

export const dynamic = 'force-dynamic';
export const metadata = {
  title: 'Program Holder Handbook | Elevate',
  robots: { index: false, follow: false },
};

export default async function ProgramHolderHandbookPage() {
  const context = await requireProgramHolder({ allowPendingApproval: true });
  const signingState = context.mode === 'holder'
    ? await context.db.from('program_holder_acknowledgements')
        .select('document_type,acknowledged_at')
        .eq('user_id', context.profile.id)
        .in('document_type', ['handbook_signature_v1', 'handbook'])
    : null;
  const signature = signingState?.data?.find((row) => row.document_type === 'handbook_signature_v1');
  const acknowledged = signingState?.data?.some((row) => row.document_type === 'handbook');
  const isAchieve = context.mode !== 'admin' && context.holderId === ACHIEVE_HOLDER_ID;
  const sections = [
    [
      'Assigned applicants',
      'Contact each applicant routed to your dashboard promptly. Explain the approved program, document the call outcome, identify barriers, and coordinate enrollment. A dashboard assignment is not proof of enrollment, funding approval, or completion.',
    ],
    [
      'Student records',
      'Maintain accurate enrollment, attendance, 48-hour WorkOne progress, milestones, completion evidence, and credential records for every assigned student.',
    ],
    [
      'Office Mail and Elevate administration',
      'Use Office Mail inside your Program Holder portal to contact Elevate administration about applicants, documents, enrollment, funding, attendance, scheduling, or support. Open Office Mail, choose the authorized administrative recipient, enter a descriptive subject and message, and send. Do not rely on outside personal email for official student records.',
    ],
    [
      'Calendar and meetings',
      'Open Calendar & Meetings to review the live calendar, scheduled appointments, and meeting invitations. Select Create a meeting, choose an assigned student, date, time, and available meeting method, then save. Verify the meeting appears on the calendar. If it does not, contact Elevate through Office Mail.',
    ],
    [
      'Communication',
      'Contact students about attendance, deadlines, missing documents, onboarding, and career services through approved portal channels. Record meaningful follow-up notes.',
    ],
    [
      'Training delivery',
      'Deliver the approved curriculum, document hands-on skills, verify practical competency, and complete progress updates before the training end date.',
    ],
    [
      'Registered apprenticeship',
      'For any occupation identified in the portal as registered, follow the controlling approved standards and apprenticeship agreement for work processes, related instruction, supervision ratio, probation, progressive wages, equal opportunity, complaints, and records. Do not substitute generic hour totals for the approved standard.',
    ],
    [
      'Indiana licensed occupations',
      'For occupations regulated by the Indiana Professional Licensing Agency, verify the current individual, instructor, school, salon, shop, or facility license requirements that apply to the assigned pathway. Portal content does not create or replace a state license.',
    ],
    [
      'Documents and media',
      'Upload current licenses, insurance, W-9, training plans, profile photo, and authorized student training photos or videos through protected storage.',
    ],
    [
      'Privacy and security',
      'Use student information only for authorized training and workforce purposes. Do not download, disclose, or share protected records outside approved systems.',
    ],
    [
      'Closeout and payment',
      'Complete all student back work, hour sign-offs, credential dates, required agreements, and payout verification before requesting released funds.',
    ],
    [
      'Career services',
      'Direct graduates to their student dashboards and Career Services feed and continue recording placement and follow-up outcomes.',
    ],
  ];
  return (
    <main className="min-h-screen bg-slate-50 px-4 py-8 sm:px-6">
      <div className="mx-auto max-w-4xl">
        <Link href="/program-holder/documents" className="text-sm font-bold text-blue-700">
          ← Back to documents and signatures
        </Link>
        <div className="mt-5 rounded-3xl bg-slate-950 p-6 text-white sm:p-9">
          <p className="text-xs font-black uppercase tracking-[0.18em] text-blue-300">
            Required reading and acknowledgement
          </p>
          <h1 className="mt-2 text-3xl font-black">Program Holder Handbook</h1>
          <p className="mt-3 max-w-2xl text-slate-300">
            Operational guidelines for authorized Program Holders delivering Elevate for Humanity
            workforce training.
          </p>
          {context.mode === 'holder' && !signingState?.error && (
            <a href="#sign-handbook" className="mt-3 inline-flex min-h-11 items-center font-bold text-blue-200 underline">
              {signature || acknowledged ? 'View handbook status' : 'Jump to electronic signature'}
            </a>
          )}
        </div>
        <div className="mt-6"><PartnerStandards /></div>
        <div className="mt-6 grid gap-4">
          {sections.map(([title, body], index) => (
            <section
              key={title}
              className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
            >
              <p className="text-xs font-black uppercase tracking-wide text-blue-700">
                Section {index + 1}
              </p>
              <h2 className="mt-1 text-xl font-black text-slate-950">{title}</h2>
              <p className="mt-2 text-sm leading-6 text-slate-700">{body}</p>
            </section>
          ))}
        </div>
        {!isAchieve && <section className="mt-6 rounded-2xl border border-amber-300 bg-amber-50 p-5">
          <h2 className="font-black text-amber-950">Non-compete and non-solicitation</h2>
          <p className="mt-2 text-sm leading-6 text-amber-900">
            The Program Holder agrees not to use Elevate confidential information, student
            relationships, referral sources, curriculum, or program opportunities to divert enrolled
            or referred participants away from Elevate or to solicit those participants for a
            competing training arrangement outside the authorized Program Holder relationship. This
            obligation applies during the relationship and for 12 months after it ends, only to the
            extent permitted by applicable law. It does not prohibit lawful employment or operation
            of an independent trade business that does not misuse Elevate information or
            relationships.
          </p>
          <p className="mt-2 text-xs font-bold text-amber-800">
            The signed acknowledgement records the version reviewed, signer, timestamp, IP address,
            and user agent.
          </p>
        </section>}
        {context.mode === 'holder' ? signingState?.error ? (
          <p role="alert" className="mt-6 rounded-xl bg-amber-50 p-4">Signature status could not load. Reload this page to retry.</p>
        ) : acknowledged && !signature ? (
          <p id="sign-handbook" role="status" className="mt-6 scroll-mt-24 rounded-xl bg-emerald-50 p-4 font-semibold text-emerald-900">
            Your handbook acknowledgement is on file. No further action is needed here.
          </p>
        ) : <ProgramHolderHandbookSignature existingSignedAt={signature?.acknowledged_at ?? null} /> : (
          <p className="mt-6 rounded-xl bg-blue-50 p-4">This view is read only. Sign from your own Program Holder account.</p>
        )}
        <div className="mt-6 flex flex-wrap gap-3">
          <Link href="/program-holder/inbox" className="rounded-xl border border-blue-300 bg-white px-5 py-3 text-sm font-black text-blue-800">Contact Elevate via Office Mail</Link>
          <Link href="/program-holder/meetings" className="rounded-xl border border-blue-300 bg-white px-5 py-3 text-sm font-black text-blue-800">Open calendar</Link>
          <Link
            href="/program-holder/documents"
            className="rounded-xl bg-blue-700 px-5 py-3 text-sm font-black text-white"
          >
            Return to documents and signatures
          </Link>
          <Link href="/program-holder/agreements" className="rounded-xl border px-5 py-3 text-sm font-bold">
            Review your assigned agreements
          </Link>
        </div>
      </div>
    </main>
  );
}
