import { getAgentRoster } from '@/lib/ai/agent-registry';
import {
  readAgentRosterLedger,
  type AgentRosterLedgerState,
} from '@/lib/ai/agent-roster-ledger';
import { requireAdminClient } from '@/lib/supabase/admin';

/**
 * The AI Team roster surface (owner order, Dec 23, 2026: "I need
 * each product to show me what agent means what"). Renders ONLY the
 * canonical roster from the registry (lib/ai/agent-registry.ts +
 * lib/ai/lanes.ts) — this component holds no roster copy of its own —
 * with live counts read from each agent's own ledger. If the ledger
 * read fails, the counts are shown as unavailable; a number is never
 * invented to fill the space.
 */
export default async function AgentRosterPanel() {
  const roster = getAgentRoster();
  let ledger: AgentRosterLedgerState | null = null;
  try {
    const db = await requireAdminClient();
    ledger = await readAgentRosterLedger(db);
  } catch {
    ledger = null;
  }

  return (
    <section className="mx-auto w-full max-w-6xl px-6 pb-10">
      <h2 className="text-2xl font-bold text-slate-900">What each agent means</h2>
      <p className="mt-1 max-w-3xl text-slate-600">
        Every member of the AI team, in plain words: what its name is, the one job it owns, what
        it takes in, what finished work it puts out, and where its proof lives. The counts are
        read live from each agent&rsquo;s own record.
      </p>
      {ledger === null ? (
        <p className="mt-4 rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-900">
          Live counts are unavailable right now — the ledger read failed, so no numbers are
          shown rather than guessed ones.
        </p>
      ) : null}
      <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {roster.map((entry) => {
          const metrics = ledger?.[entry.key] ?? [];
          return (
            <article
              key={entry.key}
              className="flex flex-col rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
            >
              <h3 className="text-lg font-bold text-slate-900">{entry.name}</h3>
              <p className="text-sm font-medium text-slate-500">{entry.plainName}</p>
              <dl className="mt-4 space-y-3 text-sm">
                <div>
                  <dt className="font-semibold text-slate-700">Its job</dt>
                  <dd className="text-slate-600">{entry.job}</dd>
                </div>
                <div>
                  <dt className="font-semibold text-slate-700">Takes in</dt>
                  <dd className="text-slate-600">{entry.takesIn}</dd>
                </div>
                <div>
                  <dt className="font-semibold text-slate-700">Puts out</dt>
                  <dd className="text-slate-600">{entry.putsOut}</dd>
                </div>
                <div>
                  <dt className="font-semibold text-slate-700">Where its proof lives</dt>
                  <dd className="text-slate-600">{entry.proof}</dd>
                </div>
              </dl>
              {metrics.length > 0 ? (
                <ul className="mt-4 space-y-1 border-t border-slate-100 pt-3 text-sm">
                  {metrics.map((metric) => (
                    <li key={metric.label} className="flex items-baseline justify-between gap-3">
                      <span className="text-slate-500">{metric.label}</span>
                      <span className="font-bold text-slate-900">{metric.count}</span>
                    </li>
                  ))}
                </ul>
              ) : null}
            </article>
          );
        })}
      </div>
    </section>
  );
}
