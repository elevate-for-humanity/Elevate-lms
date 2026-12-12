import { PortalEmailPage, portalEmailMetadata } from '@/components/communications/PortalEmailPage';
import { ParisCareerGuide } from '@/components/career/ParisCareerGuide';

export const dynamic = 'force-dynamic';
export const metadata = portalEmailMetadata;
export default function LearnerEmailPage() {
  return (
    <div className="space-y-6">
      <ParisCareerGuide current="email" done={['orientation', 'dashboard']} />
      <PortalEmailPage />
    </div>
  );
}
