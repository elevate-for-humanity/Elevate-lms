import { redirect } from 'next/navigation';

// One way to watch: lesson video plays in the lesson, not a separate library.
// Canonical entry is /lms/courses/[courseId]/lessons/[lessonId]. This route stays only so old links
// land in the right place instead of a duplicate copy.
export default function Page() {
  redirect('/lms/courses');
}
