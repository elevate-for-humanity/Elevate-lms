import { redirect } from 'next/navigation';

// One way to watch: apprentice workbook chapters live inside their lessons.
// Canonical entry is /apprentice/theory -> /lms/courses/[courseId]. This route stays only so old links
// land in the right place instead of a duplicate copy.
export default function Page() {
  redirect('/apprentice/theory');
}
