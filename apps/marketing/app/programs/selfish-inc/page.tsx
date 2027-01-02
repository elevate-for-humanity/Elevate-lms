import { permanentRedirect } from 'next/navigation';

export const dynamic = 'force-static';

export default function LegacySelfishIncPage() {
  permanentRedirect('https://rise-forward-foundation.elevateforhumanity.org');
}
