import { requireProgramHolder } from '@/lib/auth/require-program-holder';
import { InstructorScheduleTools } from '@/components/program-holder/InstructorScheduleTools';

export const dynamic = 'force-dynamic';
export const metadata = {
  title: 'Weekly Schedule & Checklist | Program Holder',
  robots: { index: false },
};

export default async function Page() {
  const ctx = await requireProgramHolder({ allowPendingApproval: true });
  return <InstructorScheduleTools readOnly={ctx.mode !== 'holder'} />;
}
