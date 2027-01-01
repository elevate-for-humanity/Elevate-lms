import { LizzyErrorsPanel } from '@/components/admin/dashboard/LizzyErrorsPanel';
import DevStudioAuditPanel from '@/components/studio/DevStudioAuditPanel';

export const dynamic = 'force-dynamic';

export default function StudioLogsPage() {
  return (
    <div className="flex h-full flex-col overflow-y-auto">
      <div className="min-h-[320px] flex-1">
        <LizzyErrorsPanel />
      </div>
      <div className="px-4 pb-4 lg:px-6 lg:pb-6">
        <DevStudioAuditPanel />
      </div>
    </div>
  );
}
