import { redirect } from 'next/navigation';

// /studio/workbooks never existed as a route and 404'd (Dec 7, 2026
// workbooks sweep, W1). Workbooks are built inside the Course Builder;
// keep the old path working as a redirect to it.
export default function StudioWorkbooksRedirectPage() {
  redirect('/studio/courses');
}
