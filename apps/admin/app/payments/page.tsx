import { redirect } from 'next/navigation';

// The admin dashboard linked to /payments, which never existed as a
// route and returned "Admin Resource Unavailable" (Dec 7, 2026 admin
// sweep). Billing and funding live at /funding; keep the old path
// working as a redirect instead of a dead end.
export default function PaymentsRedirectPage() {
  redirect('/funding');
}
