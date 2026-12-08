import { Metadata } from 'next';
import { requireRole } from '@/lib/auth/require-role';
import { requireAdminClient } from '@/lib/supabase/admin';
import { PLATFORM_DEFAULTS } from '@/lib/config/platform-config';
import Link from 'next/link';
import { GeneralSettingsClient } from './GeneralSettingsClient';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'General Settings | Admin' };

export default async function GeneralSettingsPage() {
  await requireRole(['admin']);
  const db = await requireAdminClient();

  const { data: rows } = await db
    .from('platform_settings')
    .select('key, value')
    .in('key', ['site_name', 'support_email', 'contact_phone', 'timezone']);

  // Dec 7, 2026: General Settings had NO street-address field at all. The
  // address already lives in sos_organizations (edited under Organization
  // Profile) — surface it read-only here instead of creating a third store.
  const { data: org } = await db
    .from('sos_organizations')
    .select('address_line_1, city, state, zip')
    .limit(1)
    .maybeSingle();
  const headquartersAddress = org
    ? [org.address_line_1, org.city, org.state, org.zip]
        .filter(Boolean)
        .join(', ')
        .replace(', IN,', ', IN ')
    : '';

  const settings: Record<string, string> = Object.fromEntries(
    (rows ?? []).map((r: any) => [r.key, r.value ?? '']),
  );

  // Fall back to PLATFORM_DEFAULTS so the form shows the active value, not blank
  if (!settings['site_name'])     settings['site_name']     = PLATFORM_DEFAULTS.orgName;
  if (!settings['support_email']) settings['support_email'] = PLATFORM_DEFAULTS.supportEmail;
  if (!settings['contact_phone']) settings['contact_phone'] = PLATFORM_DEFAULTS.supportPhone;
  if (!settings['timezone'])      settings['timezone']      = 'America/Indiana/Indianapolis';

  return (
    <div className="w-full space-y-6 px-6 py-6">
      <div>
        <p className="text-sm font-medium text-slate-500">
          <Link href="/settings" className="hover:text-slate-700">Settings</Link> / General
        </p>
        <h1 className="text-3xl font-bold tracking-tight text-slate-900">General Settings</h1>
        <p className="text-slate-500">
          Site identity, contact details, and timezone configuration.
        </p>
      </div>
      <div className="max-w-xl">
        <GeneralSettingsClient initialSettings={settings} />
      </div>
      <div className="max-w-xl rounded-2xl border border-slate-200 bg-white p-5">
        <h2 className="text-sm font-bold text-slate-900">Headquarters Address</h2>
        <p className="mt-1 text-sm text-slate-700">
          {headquartersAddress || '120 East Market Street, Suite 930, Indianapolis, IN 46204'}
        </p>
        <p className="mt-1 text-xs text-slate-500">
          Maintained in the Organization Profile (the source of truth for grant and contract
          prefill).{' '}
          <Link href="/settings/organization-profile" className="font-bold text-brand-blue-700 underline">
            Edit it there
          </Link>
          .
        </p>
      </div>
    </div>
  );
}
