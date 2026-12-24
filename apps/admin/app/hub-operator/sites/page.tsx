import { redirect } from 'next/navigation';
import Link from 'next/link';
import { resolveOperatorContext, contextHasActiveModule } from '@/lib/hub-operator/access';
import { OperatorShell, OperatorDenied } from '@/components/hub-operator/OperatorShell';
import { SectionCard, DataTable, Cell, PlainCell, EmptyState, formatDateTime } from '@/components/hub-operator/OperatorUi';
import { HubSiteProvisionButton } from '@/components/hub-operator/HubSiteProvisionButton';
import { loadOperatorSites, findHubOperatorId, HUB_OPERATOR_EMAIL } from '@/lib/hub-operator/operations';
import { HUB_SITE_SUBDOMAIN } from '@/lib/hub-operator/hub-site';

export const dynamic = 'force-dynamic';

export default async function HubOperatorSitesPage({
  searchParams,
}: {
  searchParams: Promise<{ viewAs?: string }>;
}) {
  const params = await searchParams;
  const ctx = await resolveOperatorContext(params.viewAs);
  if (!ctx) redirect('/unauthorized');

  const oversight = contextHasActiveModule(ctx, 'sites_oversight');
  const promotion = contextHasActiveModule(ctx, 'hub_promotion');
  if (!oversight && !promotion) {
    return (
      <OperatorShell ctx={ctx} title="Sites" activeHref="/hub-operator/sites">
        <OperatorDenied message="Neither sites oversight nor hub site & promotion is active for this dashboard. They appear here once Elizabeth grants them and the operator NDA is signed." />
      </OperatorShell>
    );
  }

  const sites = await loadOperatorSites(ctx.db).catch(() => []);
  const hubSite = sites.find((site) => site.subdomain === HUB_SITE_SUBDOMAIN) ?? null;
  const hubOperatorId = ctx.isGrantAdmin && !ctx.viewAs ? await findHubOperatorId(ctx.db).catch(() => null) : null;

  return (
    <OperatorShell
      ctx={ctx}
      title="Sites"
      description="The hub's own website, and operations oversight of the platform's tenant sites: publish status, leads and activity. Operational state only — no site finances."
      activeHref="/hub-operator/sites"
    >
      <div className="space-y-5">
        {promotion ? (
          <SectionCard title="The hub's own website">
            {hubSite ? (
              <div className="space-y-2 text-sm leading-6 text-slate-700">
                <p>
                  <span className="font-semibold text-slate-900">{hubSite.siteName ?? 'Prestige Elevation Hub'}</span>{' '}
                  — {hubSite.isPublished ? 'published' : 'not published yet'}
                  {hubSite.publicUrl ? (
                    <>
                      {' '}
                      at{' '}
                      <a className="font-semibold text-teal-800 underline" href={hubSite.publicUrl} target="_blank" rel="noreferrer">
                        {hubSite.publicUrl}
                      </a>
                    </>
                  ) : (
                    <> at https://{HUB_SITE_SUBDOMAIN}.elevateforhumanity.org once published</>
                  )}
                  .
                </p>
                <p>
                  {hubSite.leads} lead{hubSite.leads === 1 ? '' : 's'} ({hubSite.newLeads} new) · {hubSite.events}{' '}
                  recorded visits and events · updated {formatDateTime(hubSite.updatedAt)}.
                </p>
                <p>
                  The site carries the hub&apos;s booking entry points — the live room and service booking pages —
                  and Paul&apos;s own website links to it from his Hub page.
                </p>
              </div>
            ) : (
              <p className="text-sm leading-6 text-slate-700">
                The hub does not have its own website yet. Provisioning builds it as a tenant site on its own
                subdomain, from the hub&apos;s real facts, and publishes it through the platform&apos;s validated
                publication flow.
              </p>
            )}
            {!ctx.viewAs ? (
              <div className="mt-4">
                <HubSiteProvisionButton operatorUserId={hubOperatorId ?? undefined} />
              </div>
            ) : null}
          </SectionCard>
        ) : null}

        {oversight ? (
          <SectionCard title="Tenant sites — operations oversight">
            {sites.length ? (
              <DataTable headers={['Site', 'Status', 'Leads', 'Activity', 'Links']}>
                {sites.map((site) => (
                  <tr key={site.id}>
                    <Cell sub={site.subdomain ? `${site.subdomain}.elevateforhumanity.org` : 'No subdomain'}>
                      {site.siteName ?? 'Untitled site'}
                    </Cell>
                    <PlainCell>
                      {site.isPublished ? 'Published' : 'Not published'}
                      <div className="text-xs text-slate-500">updated {formatDateTime(site.updatedAt)}</div>
                    </PlainCell>
                    <PlainCell>
                      {site.leads} total · {site.newLeads} new
                      {site.latestLeadAt ? <div className="text-xs text-slate-500">latest {formatDateTime(site.latestLeadAt)}</div> : null}
                    </PlainCell>
                    <PlainCell>
                      {site.events} events
                      {site.latestEventAt ? <div className="text-xs text-slate-500">latest {formatDateTime(site.latestEventAt)}</div> : null}
                    </PlainCell>
                    <PlainCell>
                      <span className="flex flex-wrap gap-2 text-xs font-semibold">
                        {site.publicUrl ? (
                          <a className="text-teal-800 underline" href={site.publicUrl} target="_blank" rel="noreferrer">
                            Visit
                          </a>
                        ) : null}
                        <a className="text-teal-800 underline" href={site.editorUrl} target="_blank" rel="noreferrer">
                          Editor
                        </a>
                      </span>
                    </PlainCell>
                  </tr>
                ))}
              </DataTable>
            ) : (
              <EmptyState>No tenant sites are on record yet.</EmptyState>
            )}
            <p className="mt-3 text-xs leading-5 text-slate-500">
              Oversight is operational: status, leads and activity. Site finances and owner records are not part of
              this view. The hub operator of record is {HUB_OPERATOR_EMAIL}.
            </p>
          </SectionCard>
        ) : null}

        {promotion && !oversight ? (
          <p className="px-1 text-xs leading-5 text-slate-500">
            Platform-wide sites oversight is a separate grant (Sites oversight). <Link className="underline" href={`/hub-operator${ctx.viewAs ? `?viewAs=${ctx.operatorId}` : ''}`}>Back to the dashboard</Link>
          </p>
        ) : null}
      </div>
    </OperatorShell>
  );
}
