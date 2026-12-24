import { redirect } from 'next/navigation';
import Link from 'next/link';
import { resolveOperatorContext } from '@/lib/hub-operator/access';
import { OperatorShell, OperatorDenied } from '@/components/hub-operator/OperatorShell';
import { SectionCard, DataTable, Cell, PlainCell, EmptyState, formatDateTime, StatusText } from '@/components/hub-operator/OperatorUi';
import { GrantsManager } from '@/components/hub-operator/GrantsManager';
import { loadOperatorGrants, loadGrantEvents } from '@/lib/hub-operator/grants';
import { loadNdaSignature } from '@/lib/hub-operator/nda';
import { OPERATOR_WITHHELD } from '@/lib/hub-operator/modules';
import { findHubOperatorId } from '@/lib/hub-operator/operations';

export const dynamic = 'force-dynamic';

export default async function HubOperatorGrantsPage({
  searchParams,
}: {
  searchParams: Promise<{ userId?: string; viewAs?: string }>;
}) {
  const params = await searchParams;
  const ctx = await resolveOperatorContext(params.viewAs);
  if (!ctx) redirect('/unauthorized');

  if (!ctx.isGrantAdmin) {
    return (
      <OperatorShell ctx={ctx} title="Manage grants" activeHref="/hub-operator/grants">
        <OperatorDenied message="Role and module grants are Elizabeth's alone. Operators can see their granted modules on the dashboard; they cannot change them." />
      </OperatorShell>
    );
  }

  const targetUserId =
    params.userId ?? params.viewAs ?? (await findHubOperatorId(ctx.db).catch(() => null)) ?? ctx.callerId;

  const { data: targetProfile } = await ctx.db
    .from('profiles')
    .select('id, full_name, email')
    .eq('id', targetUserId)
    .maybeSingle();

  const [grants, events, nda] = await Promise.all([
    loadOperatorGrants(ctx.db, targetUserId).catch(() => []),
    loadGrantEvents(ctx.db, targetUserId).catch(() => []),
    loadNdaSignature(ctx.db, targetUserId).catch(() => null),
  ]);

  const targetName = targetProfile?.full_name ?? targetProfile?.email ?? 'Operator';

  return (
    <OperatorShell
      ctx={ctx}
      title="Manage grants"
      description="Elizabeth's grant console for the operator dashboard. Every change is logged. Modules activate for the operator only after the operator NDA is signed."
      activeHref="/hub-operator/grants"
    >
      <div className="space-y-5">
        <SectionCard
          title={`Grants for ${targetName}`}
          action={
            <Link
              href={`/hub-operator?viewAs=${targetUserId}`}
              className="rounded-lg bg-slate-100 px-3 py-1.5 text-xs font-semibold text-slate-800"
            >
              View their dashboard as they see it
            </Link>
          }
        >
          <p className="mb-2 text-sm leading-6 text-slate-700">
            {targetProfile?.email ?? ''} · NDA{' '}
            {nda ? (
              <>
                signed by {nda.signerName} on {formatDateTime(nda.signedAt)} (version {nda.agreementVersion}) — the
                signed copy is filed on their record.
              </>
            ) : (
              <>not signed yet — granted modules stay inactive until it is.</>
            )}
          </p>
          <GrantsManager targetUserId={targetUserId} initialGrants={grants} />
        </SectionCard>

        <SectionCard title="Grant history">
          {events.length ? (
            <DataTable headers={['When', 'Module', 'Change', 'Note']}>
              {events.map((event) => (
                <tr key={event.id}>
                  <PlainCell>{formatDateTime(event.createdAt)}</PlainCell>
                  <Cell>{event.moduleKey}</Cell>
                  <PlainCell>
                    <StatusText value={event.action} />
                  </PlainCell>
                  <PlainCell>{event.note ?? '—'}</PlainCell>
                </tr>
              ))}
            </DataTable>
          ) : (
            <EmptyState>No grant changes have been logged for this operator yet.</EmptyState>
          )}
        </SectionCard>

        <SectionCard title="Withheld by design — no grant exists">
          <ul className="space-y-3">
            {OPERATOR_WITHHELD.map((item) => (
              <li key={item.label} className="text-sm leading-6">
                <span className="font-semibold text-slate-900">{item.label}.</span>{' '}
                <span className="text-slate-600">{item.description}</span>
              </li>
            ))}
          </ul>
        </SectionCard>
      </div>
    </OperatorShell>
  );
}
