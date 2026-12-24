import { redirect } from 'next/navigation';
import { resolveOperatorContext, contextHasActiveModule } from '@/lib/hub-operator/access';
import { OperatorShell, OperatorDenied } from '@/components/hub-operator/OperatorShell';
import { SectionCard, DataTable, Cell, PlainCell, EmptyState, formatDateTime } from '@/components/hub-operator/OperatorUi';
import { loadOperatorOwnWebsite } from '@/lib/hub-operator/operations';
import { loadOwnerLeadAlerts } from '@/lib/hub-operator/notifications';

export const dynamic = 'force-dynamic';

export default async function HubOperatorWebsitePage({
  searchParams,
}: {
  searchParams: Promise<{ viewAs?: string }>;
}) {
  const params = await searchParams;
  const ctx = await resolveOperatorContext(params.viewAs);
  if (!ctx) redirect('/unauthorized');

  if (!contextHasActiveModule(ctx, 'website')) {
    return (
      <OperatorShell ctx={ctx} title="My website" activeHref="/hub-operator/website">
        <OperatorDenied message="The website module is not active for this dashboard. It appears here once Elizabeth grants it and the operator NDA is signed. Your Website Builder editor stays available to you independently of this dashboard." />
      </OperatorShell>
    );
  }

  const [own, leadAlerts] = await Promise.all([
    loadOperatorOwnWebsite(ctx.db, ctx.operatorId).catch(() => null),
    loadOwnerLeadAlerts(ctx.db, ctx.operatorId).catch(() => []),
  ]);
  const site = own?.site ?? null;

  return (
    <OperatorShell
      ctx={ctx}
      title="My website"
      description="Your own website's operation: editor, leads with notifications, and activity. The editor lives in the Website Builder and is yours — this dashboard never locks you out of it."
      activeHref="/hub-operator/website"
    >
      <div className="space-y-5">
        {leadAlerts.length ? (
          <SectionCard title="New lead notifications">
            <ul className="space-y-2">
              {leadAlerts.map((alert) => (
                <li key={alert.id} className="rounded-lg bg-teal-50 px-3 py-2 text-sm text-teal-950">
                  <span className="font-medium">{alert.message}</span>{' '}
                  <span className="text-xs text-teal-800">
                    {new Date(alert.createdAt).toLocaleString('en-US', { timeZone: 'America/New_York' })}
                  </span>
                </li>
              ))}
            </ul>
          </SectionCard>
        ) : null}

        <SectionCard title="Your site">
          {site ? (
            <div className="space-y-3 text-sm leading-6 text-slate-700">
              <p>
                <span className="font-semibold text-slate-900">{site.siteName ?? 'Your website'}</span> —{' '}
                {site.isPublished ? 'published' : 'not published yet'}
                {site.publicUrl ? (
                  <>
                    {' '}
                    at{' '}
                    <a className="font-semibold text-teal-800 underline" href={site.publicUrl} target="_blank" rel="noreferrer">
                      {site.publicUrl}
                    </a>
                  </>
                ) : null}
                .
              </p>
              <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                <div className="rounded-lg bg-slate-50 px-3 py-3">
                  <p className="text-2xl font-bold text-slate-900">{own?.leads.length ?? 0}</p>
                  <p className="mt-0.5 text-xs font-medium text-slate-500">Leads shown</p>
                </div>
                <div className="rounded-lg bg-slate-50 px-3 py-3">
                  <p className="text-2xl font-bold text-slate-900">{own?.events ?? 0}</p>
                  <p className="mt-0.5 text-xs font-medium text-slate-500">Recorded events</p>
                </div>
                <div className="rounded-lg bg-slate-50 px-3 py-3">
                  <p className="text-2xl font-bold text-slate-900">{own?.pageViews ?? 0}</p>
                  <p className="mt-0.5 text-xs font-medium text-slate-500">Page views</p>
                </div>
                <div className="rounded-lg bg-slate-50 px-3 py-3">
                  <p className="text-2xl font-bold text-slate-900">{own?.leadSubmissions ?? 0}</p>
                  <p className="mt-0.5 text-xs font-medium text-slate-500">Lead submissions</p>
                </div>
              </div>
              <div className="flex flex-wrap gap-2 pt-1">
                <a
                  href={site.editorUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white"
                >
                  Open the site editor
                </a>
                {site.publicUrl ? (
                  <a
                    href={site.publicUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="rounded-lg bg-slate-100 px-4 py-2 text-sm font-semibold text-slate-800"
                  >
                    Visit the live site
                  </a>
                ) : null}
              </div>
            </div>
          ) : (
            <EmptyState>
              No website is attached to your account yet. When your site is generated and published it appears here
              with its editor, leads and activity — and its ownership stays on your account, so you are never locked
              out of it.
            </EmptyState>
          )}
        </SectionCard>

        {site ? (
          <SectionCard title="Latest leads">
            {own && own.leads.length ? (
              <DataTable headers={['Lead', 'Message', 'Source', 'Status', 'Received']}>
                {own.leads.map((lead) => (
                  <tr key={lead.id}>
                    <Cell sub={[lead.email, lead.phone].filter(Boolean).join(' · ') || undefined}>{lead.name}</Cell>
                    <PlainCell>{lead.message || '—'}</PlainCell>
                    <PlainCell>{lead.sourcePath || '—'}</PlainCell>
                    <PlainCell>{lead.status}</PlainCell>
                    <PlainCell>{formatDateTime(lead.createdAt)}</PlainCell>
                  </tr>
                ))}
              </DataTable>
            ) : (
              <EmptyState>No leads yet. When a visitor submits a form on your site, the lead lands here and a notification is raised on this dashboard.</EmptyState>
            )}
          </SectionCard>
        ) : null}
      </div>
    </OperatorShell>
  );
}
