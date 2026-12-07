import { redirect } from 'next/navigation';

// The admin dashboard linked to /learner-dashboards, which never existed
// as a route and 404'd (Dec 7, 2026 workbooks sweep, W1). The instructor
// gradebook is the working surface for learner progress; keep the old
// path working as a redirect instead of a dead end (same pattern as
// /payments and /agreements).
export default function LearnerDashboardsRedirectPage() {
  redirect('/instructor/gradebook');
}
