import { permanentRedirect } from 'next/navigation';

export const dynamic = 'force-static';

export default function RiseForwardFoundationPage() {
  permanentRedirect('https://rise-forward-foundation.elevateforhumanity.org');
}
