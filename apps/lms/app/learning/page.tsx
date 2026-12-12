import { redirect } from 'next/navigation';

// One way to watch: this was a dead duplicate dashboard with fake recent lessons.
// Canonical entry is /lms/dashboard. This route stays only so old links
// land in the right place instead of a duplicate copy.
export default function Page() {
  redirect('/lms/dashboard');
}
