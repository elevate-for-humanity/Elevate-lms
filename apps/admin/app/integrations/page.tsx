export const dynamic = 'force-dynamic';

import { requireRole } from '@/lib/auth/require-role';
import { Metadata } from 'next';
import { Breadcrumbs } from '@/components/ui/Breadcrumbs';
import Link from 'next/link';
import {
  Video,
  Calendar,
  MessageSquare,
  Mail,
  CreditCard,
  Database,
  GraduationCap,
  Shield,
  CheckCircle2,
  XCircle,
  AlertCircle,
  ExternalLink,
  Settings,
} from 'lucide-react';
import { requireAdminClient } from '@/lib/supabase/admin';
import { runtimeComponent } from '@/lib/integrations/runtime-evidence';
import { hydrateProcessEnv } from '@/lib/secrets';
import { listConnectionSurface } from '@/lib/connections/service';
import ConnectedAccountsPanel from '@/components/integrations/ConnectedAccountsPanel';
import {
  RUNTIME_INTEGRATIONS,
  runtimeConfiguration,
  runtimeRequirementPresent,
} from '@/lib/integrations/runtime-status';

export const metadata: Metadata = {
  title: 'Integrations | Admin | Elevate For Humanity',
  alternates: { canonical: 'https://admin.elevateforhumanity.org/integrations' },
};

type IntegrationStatus = 'configured' | 'partial' | 'not_configured';

interface Integration {
  name: string;
  slug: string;
  description: string;
  icon: typeof Video;
  category: 'communication' | 'scheduling' | 'payments' | 'data' | 'compliance' | 'learning';
  status: IntegrationStatus;
  envVars: string[];
  docsUrl?: string;
  configUrl?: string;
}

function getStatus(envVars: string[]): IntegrationStatus {
  const allSet = envVars.every((v) => !!process.env[v]);
  if (allSet && envVars.length > 0) return 'configured';
  const someSet = envVars.some((v) => !!process.env[v]);
  if (someSet) return 'partial';
  return 'not_configured';
}

const INTEGRATIONS: Integration[] = [
  {
    name: 'Zoom',
    slug: 'zoom',
    description:
      'Video meetings with cloud recording. Creates unique Zoom links for every consultation, orientation, and class session.',
    icon: Video,
    category: 'communication',
    envVars: ['ZOOM_ACCOUNT_ID', 'ZOOM_CLIENT_ID', 'ZOOM_CLIENT_SECRET'],
    status: 'not_configured',
    docsUrl: 'https://marketplace.zoom.us/develop/create',
  },
  {
    name: 'Calendly',
    slug: 'calendly',
    description:
      'Appointment scheduling for advising, program consultations, tax prep, and workforce intake. Webhook auto-creates DB records.',
    icon: Calendar,
    category: 'scheduling',
    envVars: ['CALENDLY_API_TOKEN', 'CALENDLY_WEBHOOK_SECRET'],
    status: 'not_configured',
    docsUrl: 'https://calendly.com/integrations',
    configUrl: '/integrations/calendly',
  },
  {
    name: 'Google Calendar',
    slug: 'google-calendar',
    configUrl: '/integrations/env-manager',
    description:
      'Sync course schedules and appointments to student and staff Google Calendars via OAuth.',
    icon: Calendar,
    category: 'scheduling',
    envVars: ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET'],
    status: 'not_configured',
    docsUrl: 'https://console.cloud.google.com/apis/credentials',
  },
  {
    name: 'Microsoft Teams',
    slug: 'teams',
    description:
      'Incoming webhook notifications for enrollment alerts, application updates, and system events.',
    icon: MessageSquare,
    category: 'communication',
    envVars: ['TEAMS_WEBHOOK_URL'],
    status: 'not_configured',
    configUrl: '/integrations/teams',
  },
  {
    name: 'SendGrid (Email)',
    slug: 'sendgrid',
    description:
      'Transactional email for confirmations, approvals, notifications, and password resets.',
    icon: Mail,
    category: 'communication',
    envVars: ['SENDGRID_API_KEY'],
    status: 'not_configured',
    docsUrl: 'https://app.sendgrid.com/settings/api_keys',
  },
  {
    name: 'Stripe',
    slug: 'stripe',
    description:
      'Payment processing for licensing, course purchases, and subscription billing. Eligible payment methods are selected dynamically from the live Stripe payment configuration.',
    icon: CreditCard,
    category: 'payments',
    envVars: ['STRIPE_SECRET_KEY', 'NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY', 'STRIPE_WEBHOOK_SECRET'],
    status: 'not_configured',
    docsUrl: 'https://dashboard.stripe.com/apikeys',
  },
  {
    name: 'Affirm',
    slug: 'affirm',
    description:
      'Standalone BNPL — monthly installment financing at 0–36% APR over 3–36 months. No Stripe required.',
    icon: CreditCard,
    category: 'payments',
    envVars: ['AFFIRM_PUBLIC_KEY', 'AFFIRM_PRIVATE_KEY'],
    status: 'not_configured',
    docsUrl: 'https://docs.affirm.com/',
  },
  {
    name: 'Sezzle',
    slug: 'sezzle',
    description: 'Standalone BNPL — 4 interest-free payments over 6 weeks. No Stripe required.',
    icon: CreditCard,
    category: 'payments',
    envVars: ['SEZZLE_PUBLIC_KEY', 'SEZZLE_PRIVATE_KEY'],
    status: 'not_configured',
    docsUrl: 'https://docs.sezzle.com/',
  },
  {
    name: 'QuickBooks',
    slug: 'quickbooks',
    description: 'Sync payroll, expenses, and contractor payments with QuickBooks Online.',
    icon: CreditCard,
    category: 'payments',
    envVars: ['QB_CLIENT_ID', 'QB_CLIENT_SECRET'],
    status: 'not_configured',
    configUrl: '/integrations/quickbooks',
    docsUrl: 'https://developer.intuit.com/',
  },
  {
    name: 'Supabase',
    slug: 'supabase',
    description:
      'Database, auth, storage, and real-time subscriptions. Core platform infrastructure.',
    icon: Database,
    category: 'data',
    envVars: ['NEXT_PUBLIC_SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY'],
    status: 'not_configured',
  },

  {
    name: 'Gemini AI',
    slug: 'gemini',
    description:
      'AI tutor powered by Google Gemini 2.5 Flash. Provides Elevate-specific academic support.',
    icon: Shield,
    category: 'learning',
    envVars: ['GEMINI_API_KEY'],
    status: 'not_configured',
    configUrl: '/integrations/gemini',
  },
  {
    name: 'Intuit for Education / Edlink',
    slug: 'edlink',
    description:
      'Connect Intuit for Education to Elevate for class rostering and learning-data exchange. Configuration stays disabled until Edlink credentials and a verified OneRoster or LTI connection are present.',
    icon: GraduationCap,
    category: 'learning',
    envVars: ['EDLINK_CLIENT_ID', 'EDLINK_CLIENT_SECRET', 'EDLINK_CONNECTION_ID'],
    status: 'not_configured',
    configUrl: '/integrations/edlink',
    docsUrl: 'https://ed.link/docs/providers',
  },
  {
    name: 'LTI 1.3',
    slug: 'lti',
    description:
      'Direct LTI 1.3 is not production-active. Platform registration records exist, but Core launch, key management, Names and Roles, and grade services must pass external certification before activation.',
    icon: GraduationCap,
    category: 'learning',
    envVars: [],
    status: 'not_configured',
    configUrl: '/partners/lms-integrations',
    docsUrl: 'https://www.imsglobal.org/spec/lti/v1p3/',
  },
  {
    name: 'SCORM',
    slug: 'scorm',
    description:
      'Upload and deliver SCORM 1.2 / 2004 packages inside the LMS. Tracking via /api/scorm/tracking. Upload packages at /admin/course-import.',
    icon: Database,
    category: 'learning',
    envVars: ['SCORM_STORAGE_BUCKET'],
    status: 'not_configured',
    configUrl: '/course-import',
  },
  {
    name: 'xAPI / TinCan',
    slug: 'xapi',
    description:
      'Experience API — records learning statements (completed, passed, scored) to an LRS. Statements sent via /api/xapi/statement.',
    icon: Database,
    category: 'learning',
    envVars: ['XAPI_LRS_ENDPOINT', 'XAPI_LRS_USERNAME', 'XAPI_LRS_PASSWORD'],
    status: 'not_configured',
    docsUrl: 'https://xapi.com/',
  },
];

const statusConfig: Record<
  IntegrationStatus,
  { label: string; color: string; Icon: typeof CheckCircle2 }
> = {
  configured: {
    label: 'Configuration present',
    color: 'bg-brand-green-100 text-brand-green-700',
    Icon: CheckCircle2,
  },
  partial: { label: 'Partial', color: 'bg-amber-100 text-amber-700', Icon: AlertCircle },
  not_configured: { label: 'Not Configured', color: 'bg-slate-100 text-slate-500', Icon: XCircle },
};

const categoryLabels: Record<string, string> = {
  communication: 'Communication',
  scheduling: 'Scheduling',
  payments: 'Payments',
  data: 'Data & CRM',
  compliance: 'Compliance',
  learning: 'Learning',
};

export default async function AdminIntegrationsPage({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const auth = await requireRole(['admin', 'staff']);
  await hydrateProcessEnv();
  // Connected accounts are per-user registry state (lib/connections) —
  // the one part of this page that is NOT platform env configuration.
  const resolvedParams = searchParams ? await searchParams : {};
  const connectedParam = typeof resolvedParams.connected === 'string' ? resolvedParams.connected : null;
  const connectionErrorParam =
    typeof resolvedParams.connection_error === 'string' ? resolvedParams.connection_error : null;
  const connectionNotice = connectionErrorParam
    ? `Connection failed: ${connectionErrorParam}`
    : connectedParam
      ? `${connectedParam === 'github' ? 'GitHub' : connectedParam === 'supabase' ? 'Supabase' : connectedParam} connected.`
      : null;
  let connectionSurface: Awaited<ReturnType<typeof listConnectionSurface>> = [];
  let connectionSurfaceError = false;
  try {
    connectionSurface = await listConnectionSurface(auth.user.id);
  } catch {
    connectionSurfaceError = true;
  }
  const canonicalIds = new Set(RUNTIME_INTEGRATIONS.map((item) => item.id));
  const aliases: Record<string, string> = { 'google-calendar': 'google', sendgrid: 'sendgrid-inbound' };
  const providerId = (slug: string) => aliases[slug] || slug;
  const existing = INTEGRATIONS.filter(item => item.slug !== 'stripe');
  const missing = RUNTIME_INTEGRATIONS.filter(item => !existing.some(row => providerId(row.slug) === item.id));
  const catalog: Integration[] = [...existing, ...missing.map(item => ({
    name: item.id.replace(/-/g, ' ').replace(/\b\w/g, letter => letter.toUpperCase()), slug: item.id,
    description: 'Runtime configuration and verified connection evidence for this platform service.',
    icon: Database, category: 'data' as const, envVars: [...item.required], status: 'not_configured' as const,
  }))];
  const db = await requireAdminClient();
  const { data: evidence, error: evidenceError } = await db.from('platform_integrations')
    .select('provider,status,metadata').is('tenant_id', null).eq('integration_type', runtimeComponent());
  const integrations = catalog.map((i) => {
    if (!canonicalIds.has(providerId(i.slug))) {
      return { ...i, status: i.envVars.length > 0 ? getStatus(i.envVars) : i.status };
    }
    const runtime = runtimeConfiguration(providerId(i.slug));
    const status: IntegrationStatus = runtime.configured
      ? 'configured'
      : runtime.partial
        ? 'partial'
        : 'not_configured';
    return { ...i, status };
  });

  const configuredCount = integrations.filter((i) => i.status === 'configured').length;
  const partialCount = integrations.filter((i) => i.status === 'partial').length;

  const categories = Object.entries(
    integrations.reduce<Record<string, Integration[]>>((acc, i) => {
      (acc[i.category] ||= []).push(i);
      return acc;
    }, {}),
  );

  return (
    <div className="min-h-screen bg-white">
      <div className="max-w-7xl mx-auto px-4 py-4">
        <Breadcrumbs items={[{ label: 'Admin', href: '/' }, { label: 'Integrations' }]} />
      </div>

      <div className="max-w-7xl mx-auto px-4 py-8">
        <Link
          href="/integrations/env-manager"
          className="mb-8 flex flex-col gap-1 rounded-xl border-2 border-brand-blue-200 bg-brand-blue-50 p-5 transition-colors hover:border-brand-blue-400 sm:flex-row sm:items-center sm:justify-between"
        >
          <div>
            <p className="text-sm font-semibold text-slate-900">Environment Manager</p>
            <p className="mt-0.5 text-xs text-slate-600">
              Review the effective runtime configuration. Secret values remain in the protected
              secret store and are never displayed or saved as plaintext settings.
            </p>
          </div>
          <span className="inline-flex items-center gap-1 text-sm font-medium text-brand-blue-700">
            Open Env Manager
            <ExternalLink className="h-4 w-4" />
          </span>
        </Link>

        {/* Connected accounts — real per-user registry state */}
        {connectionSurfaceError ? (
          <section className="mb-10">
            <h2 className="text-xl font-bold text-slate-900 mb-1">Your Connected Accounts</h2>
            <p className="text-sm text-red-700">
              Connected-account state is unavailable right now. Nothing is shown as connected
              until the registry can be read.
            </p>
          </section>
        ) : (
          <ConnectedAccountsPanel initialProviders={connectionSurface} notice={connectionNotice} />
        )}

        {/* Stats */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mb-10">
          <div className="bg-white rounded-lg shadow-sm border p-6">
            <p className="text-sm text-slate-500 mb-1">Total Integrations</p>
            <p className="text-3xl font-bold text-slate-900">{integrations.length}</p>
          </div>
          <div className="bg-white rounded-lg shadow-sm border p-6">
            <p className="text-sm text-slate-500 mb-1">Configuration present</p>
            <p className="text-3xl font-bold text-brand-green-600">{configuredCount}</p>
          </div>
          <div className="bg-white rounded-lg shadow-sm border p-6">
            <p className="text-sm text-slate-500 mb-1">Needs Setup</p>
            <p className="text-3xl font-bold text-slate-400">
              {integrations.length - configuredCount - partialCount}
            </p>
          </div>
        </div>

        {/* Integration cards by category */}
        {categories.map(([category, items]) => (
          <section key={category} className="mb-10">
            <h2 className="text-xl font-bold text-slate-900 mb-4">
              {categoryLabels[category] || category}
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {items.map((integration) => {
                const { label, color, Icon: StatusIcon } = statusConfig[integration.status];
                const IntIcon = integration.icon;
                return (
                  <div
                    key={integration.slug}
                    className="bg-white rounded-xl shadow-sm border p-6 flex flex-col"
                  >
                    <div className="flex items-start justify-between mb-3">
                      <div className="flex items-center gap-3">
                        <div className="w-10 h-10 rounded-lg bg-slate-100 flex items-center justify-center">
                          <IntIcon className="w-5 h-5 text-slate-700" />
                        </div>
                        <h3 className="font-semibold text-lg text-slate-900">{integration.name}</h3>
                      </div>
                      <span
                        className={`inline-flex items-center gap-1 text-xs font-medium px-2.5 py-1 rounded-full ${color}`}
                      >
                        <StatusIcon className="w-3.5 h-3.5" />
                        {label}
                      </span>
                    </div>
                    <p className="text-sm text-slate-600 mb-4 flex-1">{integration.description}</p>
                    {(() => {
                      const row = evidenceError ? null : evidence?.find(item => item.provider === providerId(integration.slug));
                      const checked = typeof row?.metadata?.checked_at === 'string' ? row.metadata.checked_at : null;
                      const age = checked ? Date.now() - Date.parse(checked) : NaN;
                      const connected = row?.status === 'connected' && row.metadata?.authenticated === true && age >= 0 && age < 600_000;
                      return <div className="mb-4 text-sm text-slate-700">
                        <p>{connected ? 'API authentication verified' : evidenceError ? 'Connection monitoring unavailable' : 'Connection unverified'}</p>
                        {checked && <p className="text-xs">Last checked: <time dateTime={checked}>{checked}</time></p>}
                      </div>;
                    })()}
                    <div className="flex gap-2 mt-auto">
                      {integration.configUrl && (
                        <Link
                          href={integration.configUrl}
                          className="flex items-center gap-1 text-sm font-medium text-brand-blue-600 hover:text-brand-blue-700"
                        >
                          <Settings className="w-4 h-4" /> Configure
                        </Link>
                      )}
                      {integration.docsUrl && (
                        <a
                          href={integration.docsUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex items-center gap-1 text-sm font-medium text-slate-500 hover:text-slate-700 ml-auto"
                        >
                          <ExternalLink className="w-4 h-4" /> Docs
                        </a>
                      )}
                    </div>
                    {integration.status !== 'configured' && integration.envVars.length > 0 && (
                      <div className="mt-3 pt-3 border-t border-slate-100">
                        <p className="text-xs text-slate-400">Required env vars:</p>
                        <div className="flex flex-wrap gap-1 mt-1">
                          {integration.envVars.map((v) => (
                            <span
                              key={v}
                              className={`text-xs px-1.5 py-0.5 rounded font-mono ${runtimeRequirementPresent(v) ? 'bg-brand-green-50 text-brand-green-700' : 'bg-slate-100 text-slate-400'}`}
                            >
                              {v}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
