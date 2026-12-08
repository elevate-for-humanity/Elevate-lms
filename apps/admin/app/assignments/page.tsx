import { redirect } from 'next/navigation';

// /assignments never existed as an admin route and 404'd (Dec 7, 2026
// workbooks sweep, W1). Assignment submissions live at
// /instructor/submissions; keep the old path working as a redirect.
export default function AssignmentsRedirectPage() {
  redirect('/instructor/submissions');
}
