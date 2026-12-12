import 'server-only';
import {
  titles,
  labels,
  toolNames,
  type Equipment,
  type CallResult,
  type Reading,
} from '@/lib/lms/hvac-service-call';
import { createClient } from '@/lib/supabase/server';
import { HVAC_COURSE_ID } from '@/lib/lms/hvac-workbook-contract';
import { getHvacSimulationDefinition } from '@/lib/lms/hvac-course-simulations';

/** Authenticated RLS restricts rows to licensed course/cohort assignments. */
export default async function HvacSimulationReview({ page }: { page?: string } = {}) {
  const size = 20;
  const current = typeof page === 'string' && /^[1-9]\d{0,5}$/.test(page) ? Number(page) : 1;
  const start = (current - 1) * size;
  const href = (target: number) =>
    '?view=reviews&simulationPage=' + target + '#hvac-simulation-review';
  const db = await createClient();
  const { data, error } = await db
    .from('interaction_progress')
    .select(
      'learner_id,lesson_id,interaction_id,score,attempts,completed,updated_at,weak_objectives,history:answers->calls',
    )
    .eq('course_id', HVAC_COURSE_ID)
    .eq('interaction_type', 'simulation')
    .like('interaction_id', 'hvac-sim:%')
    .order('updated_at', { ascending: false })
    .order('id', { ascending: true })
    .range(start, start + size);
  if (error) throw new Error('Simulation review evidence could not be loaded');
  return (
    <section
      id="hvac-simulation-review"
      aria-label="HVAC simulation practice review"
      className="mt-8 space-y-4"
    >
      <h2 className="text-2xl font-bold">Simulation practice review</h2>
      <p>
        Server-scored practice only. These results do not verify physical hands-on hours or
        certification.
      </p>
      {(current > 1 || (data?.length ?? 0) > size) && (
        <nav aria-label="Saved simulation pages" className="flex flex-wrap items-center gap-4">
          {current > 1 && (
            <a className="py-3 font-bold text-blue-800 underline" href={href(current - 1)}>
              Newer labs
            </a>
          )}
          <span>Page {current}</span>
          {(data?.length ?? 0) > size && (
            <a className="py-3 font-bold text-blue-800 underline" href={href(current + 1)}>
              Older labs
            </a>
          )}
        </nav>
      )}
      {!data?.length ? (
        <p>
          {current > 1
            ? 'No further saved labs on this page.'
            : 'No saved simulation evidence is visible in your assigned scope.'}
        </p>
      ) : (
        <ul className="space-y-3">
          {data.slice(0, size).map((row) => (
            <li
              key={`${row.learner_id}-${row.lesson_id}-${row.interaction_id}`}
              className="break-words rounded-xl border p-4"
            >
              <h3 className="font-bold">
                {row.interaction_id?.startsWith('hvac-sim:service-call:v1:')
                  ? 'Independent service call · ' +
                    titles[row.interaction_id.split(':').at(-1) as Equipment]
                  : getHvacSimulationDefinition(row.lesson_id)?.title || 'HVAC lab'}
              </h3>
              <p>Learner reference: {row.learner_id}</p>
              <p>
                Best score: {row.score ?? 'Not scored'} · Attempts: {row.attempts} ·{' '}
                {row.completed ? 'Mastered' : 'In progress'}
              </p>
              <p>Saved: {row.updated_at}</p>
              {row.interaction_id?.startsWith('hvac-sim:service-call:v1:') &&
                Array.isArray(row.history) &&
                row.history.map(
                  (call: { result?: CallResult; readings: Reading[] }, index: number) => (
                    <details key={index} className="my-2 rounded-lg border p-3">
                      <summary className="cursor-pointer font-bold">
                        Attempt {index + 1} ·{' '}
                        {call.result ? call.result.score + '/100' : 'In progress'}
                      </summary>
                      {call.result && (
                        <>
                          <p>Diagnosis selected — {call.result.selection}</p>
                          <p>
                            Accuracy {call.result.diagnosis}/45 · Evidence {call.result.evidence}/20
                            · Efficiency {call.result.efficiency}/15 · Safety {call.result.safety}
                            /20
                          </p>
                          <p>{call.result.feedback}</p>
                        </>
                      )}
                      <ol className="ml-5 list-decimal">
                        {call.readings.map((r, i) => (
                          <li key={i}>
                            {labels[r.point]} · {toolNames[r.tool]} · {r.value}
                          </li>
                        ))}
                      </ol>
                    </details>
                  ),
                )}
              {row.weak_objectives?.length ? (
                <p>Review objectives: {row.weak_objectives.join('; ')}</p>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
