import type { Metadata } from 'next';
import HealthcareProgramPage, {
  generateMetadata as healthcareMetadata,
} from '../healthcare-training/[slug]/page';
import { PLATFORM_DEFAULTS } from '@/lib/config/platform-config';
export default function ProgramPage() {
  return HealthcareProgramPage({ params: Promise.resolve({ slug: 'home-health-aide' }) });
}
export async function generateMetadata(): Promise<Metadata> {
  const metadata = await healthcareMetadata({
    params: Promise.resolve({ slug: 'home-health-aide' }),
  });
  // This wrapper serves the Home Health Aide program at
  // /programs/home-health-aide. The shared healthcare template
  // canonicalizes to its own path, so re-point the canonical at the
  // URL this route actually serves — this page used to inherit the
  // /programs layout canonical and surrender its indexing to the
  // catalog page (Search Console, Dec 24, 2026).
  return {
    ...metadata,
    alternates: { canonical: `${PLATFORM_DEFAULTS.siteUrl}/programs/home-health-aide` },
  };
}
