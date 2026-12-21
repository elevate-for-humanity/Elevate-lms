import type { Metadata } from 'next';
import { redirect } from 'next/navigation';

export const metadata: Metadata = {
  title: 'Course Builder',
  robots: { index: false, follow: false },
};

// Canonical builder is Admin Studio; this portal previously showed invented
// platform statistics.
export default function BuilderPortal() {
  redirect('https://admin.elevateforhumanity.org/studio/courses');
}
