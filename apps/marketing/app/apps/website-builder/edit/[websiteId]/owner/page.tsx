import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { canManageHostedWebsite } from '@/lib/websites/can-manage-hosted-website';
import { summarizeReferrerSources } from '@/lib/websites/referrer-source';
import { COURSE_BUILDER_CREDIT_COSTS } from '@/lib/course-builder/credits';
import { OwnerLeadActions } from './OwnerLeadActions';
import { OwnerContacts } from './OwnerContacts';
import { OwnerTeamChat } from './OwnerTeamChat';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Your Website Dashboard | Elevate',
  robots: { index: false, follow: false },
};

type Props = { params: Promise<{ websiteId: string }> };

const COST_LABELS: Record<string, string> = {
  generate: 'Build a full course',
  integrated: 'Build a full course (integrated build)',
  'generate-from-blueprint': 'Build a course from a blueprint',
  repair: 'Repair or complete an existing course',
  'generate-missing': 'Fill in missing parts of a course',
  assessment: 'Add an assessment to a course',
  'queue-media': 'Queue course media',
  'ai-write': 'AI writing help',
};

export default async function WebsiteOwnerPage({ params }: Props) {
  const { websiteId } = await params;
  const supabase = await createClient();
  const verifiedSession = await getVerifiedUser(supabase);
  if (verifiedSession.status === 'verification_unavailable') {
    throw new Error('AUTH_VERIFICATION_UNAVAILABLE');
  }
  const user = verifiedSession.user;
  if (!user) redirect(`/login?redirect=/apps/website-builder/edit/${websiteId}/owner`);

  // Owner access comes from canManageHostedWebsite alone (site owner account,
  // a website_collaborators grant, or platform staff for that site's
  // organization). Unlike the editor, this dashboard is NOT behind the
  // individual website-builder app subscription: it is the customer owner's
  // window into their own site, and nothing else on the platform.
  const admin = await requireAdminClient();
  const { data: site } = await admin
    .from('user_websites')
    .select('id, site_name, subdomain, organization_id, is_published')
    .eq('id', websiteId)
    .maybeSingle();
  if (!site || !(await canManageHostedWebsite(admin, websiteId, user.id))) notFound();

  const { data: domains } = await admin
    .from('website_domains')
    .select('hostname, mode')
    .eq('website_id', websiteId)
    .eq('status', 'active');
  const publicHost =
    (domains || []).find((d: any) => typeof d.hostname === 'string' && d.hostname.startsWith('www.'))?.hostname ||
    (domains || [])[0]?.hostname ||
    null;
  const publicUrl = publicHost
    ? `https://${publicHost}/`
    : site.subdomain
      ? `https://www.elevateforhumanity.org/sites/${site.subdomain}`
      : null;
  const internalHosts = [
    'elevateforhumanity.org',
    ...(publicHost ? [publicHost, publicHost.replace(/^www\./, '')] : []),
  ];

  const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
  const { data: events } = await admin
    .from('tenant_site_events')
    .select('event_name, path, referrer, session_key, created_at')
    .eq('website_id', websiteId)
    .gte('created_at', since)
    .order('created_at', { ascending: false })
    .limit(5000);
  const rows = events || [];
  const pageViews = rows.filter((row: any) => row.event_name === 'page_view');
  const uniqueSessions = new Set(pageViews.map((row: any) => row.session_key).filter(Boolean)).size;
  const leadEvents = rows.filter((row: any) => row.event_name === 'lead_submitted').length;
  const clickEvents = rows.filter((row: any) =>
    ['cta_click', 'booking_click', 'product_click'].includes(row.event_name),
  ).length;
  const sources = summarizeReferrerSources(
    pageViews.map((row: any) => row.referrer),
    internalHosts,
  );
  const pageCounts = new Map<string, number>();
  for (const row of pageViews) {
    const path = row.path || '/';
    pageCounts.set(path, (pageCounts.get(path) || 0) + 1);
  }
  const topPages = [...pageCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10);

  const { data: leads } = await admin
    .from('tenant_site_leads')
    .select('id, name, email, phone, message, source_path, status, created_at')
    .eq('website_id', websiteId)
    .order('created_at', { ascending: false })
    .limit(50);

  const { data: contacts } = await admin
    .from('tenant_site_contacts')
    .select('id, name, email, phone, company, notes, origin, origin_detail, created_at')
    .eq('website_id', websiteId)
    .order('created_at', { ascending: false })
    .limit(200);

  // Course Builder credits for this site's tenant, when the site belongs to
  // an organization that has been given a platform tenant.
  let wallet: any = null;
  if (site.organization_id) {
    const { data: org } = await admin
      .from('organizations')
      .select('tenant_id')
      .eq('id', site.organization_id)
      .maybeSingle();
    if (org?.tenant_id) {
      const { data } = await admin
        .from('tenant_course_builder_credit_wallets')
        .select('balance, lifetime_granted, lifetime_used, current_period_start, current_period_end')
        .eq('tenant_id', org.tenant_id)
        .eq('app_slug', 'course-creation-learning-platform')
        .maybeSingle();
      wallet = data;
    }
  }

  return (
    <main className="min-h-screen bg-slate-50 px-4 py-10">
      <div className="mx-auto max-w-6xl">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-xs font-black uppercase tracking-widest text-brand-red-700">Your website</p>
            <h1 className="mt-1 text-3xl font-black text-slate-950">{site.site_name || 'Your Website'} — Owner Dashboard</h1>
            <p className="mt-2 max-w-2xl text-slate-600">
              Everything here is about your website only: who visits, where they come from, and the people who
              reach out through it.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {publicUrl ? (
              <a
                href={publicUrl}
                target="_blank"
                rel="noreferrer"
                className="rounded-xl bg-slate-950 px-4 py-2 font-bold text-white"
              >
                View your site
              </a>
            ) : null}
            <Link
              href="/apps/course-builder"
              className="rounded-xl border border-slate-300 bg-white px-4 py-2 font-bold text-slate-800"
            >
              Course Builder
            </Link>
            <Link
              href={`/apps/website-builder/edit/${websiteId}`}
              className="rounded-xl border border-slate-300 bg-white px-4 py-2 font-bold text-slate-800"
            >
              Site editor
            </Link>
          </div>
        </div>

        <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[
            ['Page views (30 days)', pageViews.length],
            ['Visitors (sessions)', uniqueSessions],
            ['Inquiries sent from your site', leadEvents],
            ['Button clicks tracked', clickEvents],
          ].map(([label, value]) => (
            <div key={String(label)} className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
              <p className="text-sm font-bold text-slate-500">{label}</p>
              <p className="mt-2 text-3xl font-black text-slate-950">{value}</p>
            </div>
          ))}
        </div>

        <div className="mt-6 grid gap-6 lg:grid-cols-2">
          <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
            <h2 className="text-xl font-black text-slate-950">Where your visitors come from</h2>
            {!sources.length ? (
              <p className="mt-4 text-sm text-slate-500">
                No visits recorded in the last 30 days yet. Once people start visiting your site, you will see
                here whether they found you through Google, Facebook, another site, or came straight to you.
              </p>
            ) : (
              <div className="mt-4 divide-y divide-slate-100">
                {sources.map((source) => (
                  <div key={source.label} className="flex items-center justify-between gap-4 py-3 text-sm">
                    <span className="font-semibold text-slate-700">{source.label}</span>
                    <span className="font-black text-slate-950">{source.count}</span>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
            <h2 className="text-xl font-black text-slate-950">Your most-viewed pages</h2>
            {!topPages.length ? (
              <p className="mt-4 text-sm text-slate-500">No page views recorded in the last 30 days yet.</p>
            ) : (
              <div className="mt-4 divide-y divide-slate-100">
                {topPages.map(([path, count]) => (
                  <div key={path} className="flex items-center justify-between gap-4 py-3 text-sm">
                    <span className="font-semibold text-slate-700">{path}</span>
                    <span className="font-black text-slate-950">{count}</span>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>

        <section className="mt-6 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <h2 className="text-xl font-black text-slate-950">Inquiries from your website</h2>
          <p className="mt-1 text-sm text-slate-600">
            People who contacted you through your site. Mark each one as you work it, so you always know what
            still needs an answer.
          </p>
          {!leads?.length ? (
            <p className="mt-4 text-sm text-slate-500">No inquiries yet.</p>
          ) : (
            <div className="mt-4 divide-y divide-slate-100">
              {leads.map((lead: any) => (
                <article key={lead.id} className="py-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <h3 className="font-black text-slate-950">{lead.name || 'Website visitor'}</h3>
                      <div className="mt-1 flex flex-wrap gap-3 text-sm text-slate-600">
                        {lead.email ? (
                          <a href={`mailto:${lead.email}`} className="font-bold text-brand-red-700 hover:underline">
                            {lead.email}
                          </a>
                        ) : null}
                        {lead.phone ? (
                          <a href={`tel:${lead.phone}`} className="font-semibold hover:underline">
                            {lead.phone}
                          </a>
                        ) : null}
                        <span className="text-slate-400">
                          {new Date(lead.created_at).toLocaleDateString('en-US', {
                            month: 'short',
                            day: 'numeric',
                            year: 'numeric',
                          })}
                          {lead.source_path ? ` · from ${lead.source_path}` : ''}
                        </span>
                      </div>
                      {lead.message ? <p className="mt-2 max-w-3xl text-sm text-slate-700">{lead.message}</p> : null}
                    </div>
                    <OwnerLeadActions websiteId={websiteId} leadId={lead.id} status={lead.status} />
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>

        <section className="mt-6 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <h2 className="text-xl font-black text-slate-950">Your contacts</h2>
          <p className="mt-1 text-sm text-slate-600">
            Your own address book for this website — people you add by hand, contacts you import from a
            list you already have, and inquiries you save as contacts so they are never lost. It holds
            only your website's people, and it is yours alone.
          </p>
          <OwnerContacts websiteId={websiteId} initialContacts={(contacts || []) as any} />
        </section>

        {wallet ? (
          <section className="mt-6 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
            <h2 className="text-xl font-black text-slate-950">Course Builder credits</h2>
            <p className="mt-1 text-sm text-slate-600">
              Your package includes course building. Credits come off your balance as you build, so you can
              always see where you stand. A full course, built with its assessment, uses about 2,000 credits —
              roughly a quarter of your monthly allowance.
            </p>
            <div className="mt-4 grid gap-4 sm:grid-cols-3">
              <div className="rounded-xl bg-slate-50 p-4">
                <p className="text-sm font-bold text-slate-500">Credits remaining</p>
                <p className="mt-1 text-3xl font-black text-slate-950">{wallet.balance.toLocaleString('en-US')}</p>
              </div>
              <div className="rounded-xl bg-slate-50 p-4">
                <p className="text-sm font-bold text-slate-500">Granted this period</p>
                <p className="mt-1 text-3xl font-black text-slate-950">
                  {wallet.lifetime_granted.toLocaleString('en-US')}
                </p>
              </div>
              <div className="rounded-xl bg-slate-50 p-4">
                <p className="text-sm font-bold text-slate-500">Used so far</p>
                <p className="mt-1 text-3xl font-black text-slate-950">
                  {wallet.lifetime_used.toLocaleString('en-US')}
                </p>
              </div>
            </div>
            {wallet.current_period_end ? (
              <p className="mt-3 text-sm text-slate-500">
                Current period runs through{' '}
                {new Date(wallet.current_period_end).toLocaleDateString('en-US', {
                  month: 'long',
                  day: 'numeric',
                  year: 'numeric',
                })}
                .
              </p>
            ) : null}
            <div className="mt-4 divide-y divide-slate-100">
              {Object.entries(COURSE_BUILDER_CREDIT_COSTS).map(([operation, cost]) => (
                <div key={operation} className="flex items-center justify-between gap-4 py-2.5 text-sm">
                  <span className="font-semibold text-slate-700">{COST_LABELS[operation] || operation}</span>
                  <span className="font-black text-slate-950">{cost.toLocaleString('en-US')} credits</span>
                </div>
              ))}
            </div>
            <Link
              href="/apps/course-builder"
              className="mt-4 inline-block rounded-xl bg-slate-950 px-4 py-2 font-bold text-white"
            >
              Open the Course Builder
            </Link>
          </section>
        ) : null}

        <section className="mt-6 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <h2 className="text-xl font-black text-slate-950">Your crew — one team, one chat</h2>
          <p className="mt-1 text-sm text-slate-600">
            PARIS, ELLIE, LIZZY and ZORA work on your site and your courses together, as one crew — and this
            is their one shared chat. Ask anything: the crew divides the work between them and answers you
            together, in one reply. Your conversation stays here, so you can leave and pick it back up any
            time.
          </p>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            {[
              ['PARIS', 'Your website, and coordinating the crew.'],
              ['ELLIE', 'Curriculum — directs the Course Builder and checks course content.'],
              ['LIZZY', 'Logistics — scheduling, coordination, and the day-to-day moving pieces.'],
              ['ZORA', 'Compliance — checks your site and courses against the rules.'],
            ].map(([name, job]) => (
              <div key={name} className="rounded-xl bg-slate-50 p-4">
                <p className="font-black text-slate-950">{name}</p>
                <p className="mt-1 text-sm text-slate-600">{job}</p>
              </div>
            ))}
          </div>
          <OwnerTeamChat websiteId={websiteId} />
          <p className="mt-4 text-sm text-slate-600">
            Your website also has its built-in assistant turned on, so visitors can ask questions on your site
            and their messages reach you here as inquiries.
          </p>
        </section>
      </div>
    </main>
  );
}
