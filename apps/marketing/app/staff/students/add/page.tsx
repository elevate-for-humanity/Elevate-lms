import { redirect } from 'next/navigation';
import { getAdminUrl } from '@/lib/config/admin-url';

export default function AddStudentPage() {
  redirect(getAdminUrl('/staff-portal/students/add'));
}
