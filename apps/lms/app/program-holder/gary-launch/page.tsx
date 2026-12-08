import { holderHasSignedMou } from '@/lib/program-holder/mou-signatures';
import { notFound } from 'next/navigation';
import { GaryCoordinatorLaunchKit } from '@/components/program-holder/GaryCoordinatorLaunchKit';
import { getProgramHolderWorkspace } from '@/lib/program-holder/workspace';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Gary Site Coordinator Launch Guide', robots: { index: false, follow: false } };

export default async function Page() {
  const data = await getProgramHolderWorkspace();
  if (data.mode === 'admin' || data.holder?.features?.approved_role !== 'Gary Regional Site Coordinator') notFound();
  return <GaryCoordinatorLaunchKit
    name={data.profile?.full_name || 'Gary Site Coordinator'}
    phone={data.profile?.phone || data.holder?.contact_phone}
    email={data.profile?.email || data.holder?.contact_email}
    agreementSigned={Boolean(data.holder && holderHasSignedMou(data.holder))}
    programCount={data.programs.length}
    compensation={{
      perEnrollment: Number(data.holder?.features?.custom_mou?.compensation_per_eligible_enrollment || 0),
      initial: Number(data.holder?.features?.custom_mou?.initial_payment || 0),
      completion: Number(data.holder?.features?.custom_mou?.completion_payment || 0),
    }}
  />;
}
