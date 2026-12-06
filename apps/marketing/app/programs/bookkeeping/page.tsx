import PublicProgramPage, {
  generateMetadata as programMetadata,
} from '../[program]/page';

/**
 * Canonical program page for Financial Literacy/Bookkeeping.
 *
 * The dedicated route delegates to the shared /programs/[program] renderer so
 * this program receives the exact same treatment as every other published
 * program (hero, outcomes, credentials, funding, tuition, apply CTA). The
 * previous static page at this slug announced closed enrollment and shadowed
 * the real program page.
 */
export default function BookkeepingProgramPage() {
  return PublicProgramPage({ params: Promise.resolve({ program: 'bookkeeping' }) });
}

export function generateMetadata() {
  return programMetadata({ params: Promise.resolve({ program: 'bookkeeping' }) });
}
