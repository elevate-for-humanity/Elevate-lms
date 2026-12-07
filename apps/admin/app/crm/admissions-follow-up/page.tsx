import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireRole } from '@/lib/auth/require-role';
import { getAdmissionsFollowUps } from '@/lib/admin/get-admin-dashboard-data';

export const dynamic = 'force-dynamic';
const path = '/crm/admissions-follow-up';
const pageSize = 25;

export default async function AdmissionsFollowUpPage({ searchParams }: {
  searchParams: Promise<{ page?: string }>;
}) {
  await requireRole(['admin', 'super_admin']);
  const { page = '1' } = await searchParams;
  const number = Number(page);
  if (!/^[1-9]\d*$/.test(page) || !Number.isSafeInteger(number * pageSize)) notFound();
  const leads = await getAdmissionsFollowUps();
  const offset = (number - 1) * pageSize;
  if (number > 1 && offset >= leads.length) notFound();
  return (
    <main className="mx-auto max-w-5xl space-y-5 p-6">
      <Link href="/dashboard" className="underline">Admin dashboard</Link>
      <h1 className="text-2xl font-bold">Admissions leads due for follow-up</h1>
      {leads.length === 0 ? <p>No admissions leads are due for follow-up.</p> : (
        <ul className="divide-y">
          {leads.slice(offset, offset + pageSize).map(lead => (
            <li key={lead.id} className="py-3">
              <Link href={lead.href} className="underline">{lead.name ?? 'Admissions lead'}</Link>
              <span> · {lead.days_stale} days since last activity</span>
            </li>
          ))}
        </ul>
      )}
      <nav aria-label="Admissions follow-up pages" className="flex gap-4">
        {number > 1 && <Link href={path + '?page=' + (number - 1)}>Previous</Link>}
        {offset + pageSize < leads.length && <Link href={path + '?page=' + (number + 1)}>Next</Link>}
      </nav>
    </main>
  );
}
