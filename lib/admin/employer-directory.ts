import type { SupabaseClient } from '@supabase/supabase-js';
import { isTestOrAuditProfile } from './operational-profile-query';

export async function loadEmployerDirectory(db: SupabaseClient) {
  const employers = [];
  for (let offset = 0; ; offset += 500) {
    const { data, error } = await db
      .from('employers')
      .select(
        'id,name,business_name,company_name,industry,city,state,phone,contact_phone,email,contact_email,status,approved,created_at,owner_user_id,verified_at',
      )
      .order('created_at', { ascending: false })
      .order('id', { ascending: true })
      .range(offset, offset + 499);
    if (error) throw new Error('EMPLOYER_DIRECTORY_UNAVAILABLE');
    employers.push(...(data ?? []));
    if ((data ?? []).length < 500) break;
  }
  return employers;
}

export type DirectoryEmployer = Awaited<ReturnType<typeof loadEmployerDirectory>>[number];

/** Reserved fixture identities, not fuzzy words in genuine business names. No records are removed. */
export function isTestLabeledEmployer(employer: DirectoryEmployer): boolean {
  if (
    [employer.email, employer.contact_email].some(
      (email) => email && isTestOrAuditProfile({ email }),
    )
  )
    return true;
  const names = [employer.company_name, employer.business_name, employer.name]
    .filter(Boolean)
    .map((name) => String(name).trim().toLowerCase());
  if (names.some((name) => name.startsWith('[qa'))) return true;
  return (
    names.length > 0 &&
    names.every((name) => name === 'test employer') &&
    !employer.email &&
    !employer.contact_email &&
    !employer.phone &&
    !employer.contact_phone &&
    !employer.owner_user_id &&
    !employer.verified_at &&
    employer.approved !== true
  );
}

/** Same name and same recorded contact is a review signal, never an automatic merge. */
export function employerDuplicateCandidates(employers: DirectoryEmployer[]): ReadonlySet<string> {
  const groups = new Map<string, string[]>();
  for (const employer of employers) {
    const name = String(employer.company_name || employer.business_name || employer.name || '')
      .trim()
      .toLowerCase();
    const email = String(employer.contact_email || employer.email || '')
      .trim()
      .toLowerCase();
    if (!name || !email) continue;
    const key = JSON.stringify([name, email]);
    groups.set(key, [...(groups.get(key) ?? []), employer.id]);
  }
  return new Set([...groups.values()].filter((ids) => ids.length > 1).flat());
}
