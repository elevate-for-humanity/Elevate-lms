import { redirect } from 'next/navigation';

// The admin dashboard linked to /agreements, which never existed as a
// route and returned "Admin Resource Unavailable" (Dec 7, 2026 admin
// sweep). Partner agreements live at /mou; keep the old path working
// as a redirect instead of a dead end.
export default function AgreementsRedirectPage() {
  redirect('/mou');
}
