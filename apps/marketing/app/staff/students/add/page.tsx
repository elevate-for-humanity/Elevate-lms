import { redirect } from 'next/navigation';
import { getAdminUrl } from '@/lib/config/admin-url';

export const metadata = { robots: { index: false, follow: false } };

export default function AddStudentPage() {
  redirect(getAdminUrl('/staff-portal/students/add'));
}
