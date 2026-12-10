'use client';

import { useEffect, useState } from 'react';
import type {
  HvacPracticalAttempt as Attempt,
  HvacPracticalRubric as Rubric,
} from '@/lib/lms/hvac-workbook-practicals';
import WorkbookNarration from './WorkbookNarration';

const endpoint = '/api/learner/hvac-practicals';
const button =
  'min-h-12 rounded-lg border border-teal-900 bg-teal-900 px-4 py-2 font-semibold text-white disabled:opacity-50';
const field =
  'mt-1 block w-full rounded-lg border border-slate-500 bg-white p-3 text-base text-slate-950';
type Page = { rubric: Rubric; accountId?: string; attempts: Attempt[]; preview?: boolean };
type Answers = Record<string, string>;
async function request(query: string, body?: object, owner?: string) {
  const response = await fetch(endpoint + query, {
    cache: 'no-store',
    ...(body
      ? {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(owner ? { 'x-workbook-owner': owner } : {}),
          },
          body: JSON.stringify(body),
        }
      : {}),
  });
  if (!response.ok) {
    if (response.status === 403)
      throw Error(
        'Access requires an eligible enrollment or an authorized instructor assignment. Check your course access.',
      );
    if (response.status === 409)
      throw Error('A newer record exists. Reload the saved work before trying again.');
    throw Error(
      'The server could not confirm the practical record. Check saved work before retrying.',
    );
  }
  return response.json();
}

function History({ attempts }: { attempts: Attempt[] }) {
  return (
    <div className="space-y-3">
      {attempts.map((attempt, index) => {
        const { rubric, review } = attempt;
        const previous = attempts[index + 1];
        const count = rubric.competencies.filter(
          (row) => review?.competencyResults[row.key] === true,
        ).length;
        const numeric = rubric.fields.filter((item) => item.kind === 'number');
        return (
          <details
            open={index === 0}
            key={attempt.id}
            className="rounded-xl border border-slate-300 bg-white p-4"
          >
            <summary className="cursor-pointer font-semibold">
              {previous ? 'Correction ' + (attempts.length - index - 1) : 'Original submission'} ·{' '}
              {attempt.status.replaceAll('_', ' ')} ·{' '}
              {new Date(attempt.submittedAt).toLocaleString()}
            </summary>
            <p className="my-3 font-semibold">
              Calculations correct{' '}
              {numeric.filter((item) => attempt.checks[item.key] === true).length} of{' '}
              {numeric.length}
            </p>
            {review && (
              <div className="my-3 rounded-lg bg-teal-50 p-4">
                <h5 className="font-bold">
                  Instructor comments · {new Date(review.reviewedAt).toLocaleString()}
                </h5>
                <p className="whitespace-pre-wrap break-words">{review.comments}</p>
                <p className="mt-2 font-semibold">
                  Competencies demonstrated {count} of {rubric.competencies.length}
                </p>
                <ul>
                  {rubric.competencies.map((row) => (
                    <li key={row.key}>
                      {review.competencyResults[row.key] ? 'Met' : 'Revisit'} — {row.label}
                    </li>
                  ))}
                </ul>
                {attempt.chapter === 8 && review.decision === 'approved' && review.observation && (
                  <div className="mt-3 border-t border-teal-300 pt-3">
                    <h6 className="font-bold">Supervised equipment observation</h6>
                    <p>
                      Observed on{' '}
                      <time dateTime={review.observation.observedOn}>
                        {review.observation.observedOn}
                      </time>
                    </p>
                    <p className="break-all">Checkoff reference {review.observation.reference}</p>
                  </div>
                )}
              </div>
            )}
            <dl>
              {rubric.fields.map((item) => (
                <div className="border-t py-3" key={item.key}>
                  <dt className="font-semibold">
                    {item.label} {item.unit}
                  </dt>
                  <dd className="whitespace-pre-wrap break-words">{attempt.answers[item.key]}</dd>
                  {previous && previous.answers[item.key] !== attempt.answers[item.key] && (
                    <dd className="mt-1 whitespace-pre-wrap break-words text-sm text-slate-600">
                      Previously submitted — {previous.answers[item.key]}
                    </dd>
                  )}
                  {item.kind === 'number' && (
                    <dd className="mt-2 font-semibold">
                      {attempt.checks[item.key] === true
                        ? 'Calculation correct'
                        : 'Recheck this value. ' + (item.guidance || 'Review the units.')}
                    </dd>
                  )}
                </div>
              ))}
            </dl>
          </details>
        );
      })}
    </div>
  );
}

function Worksheet({
  page,
  reload,
  readOnly,
}: {
  page: Page;
  reload: () => void;
  readOnly: boolean;
}) {
  const { rubric, attempts, accountId } = page;
  const last = attempts[0];
  const editable =
    !readOnly && !page.preview && !!accountId && (!last || last.status === 'revision_required');
  const key = ['hvac-written-v1', accountId, rubric.lessonId, last?.id || 'first'].join('.');
  const [answers, setAnswers] = useState<Answers>(last?.answers || {});
  const [attested, setAttested] = useState(false);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [draft, setDraft] = useState('');
  useEffect(() => {
    if (!editable) return;
    try {
      const saved = sessionStorage.getItem(key);
      if (saved) {
        const copy = JSON.parse(saved);
        setAnswers(
          Object.fromEntries(
            rubric.fields.map((item) => [
              item.key,
              typeof copy?.[item.key] === 'string' ? copy[item.key] : last?.answers[item.key] || '',
            ]),
          ),
        );
        setDraft('Recovered your unsent work in this tab. Check it before submitting.');
      }
    } catch {
      setDraft('Temporary storage is unavailable. Keep this tab open until submission.');
    }
    setReady(true);
  }, [key, editable, rubric, last]);
  function edit(id: string, value: string) {
    const next = { ...answers, [id]: value };
    setAnswers(next);
    setAttested(false);
    try {
      sessionStorage.setItem(key, JSON.stringify(next));
      setDraft('Draft kept in this tab only. Submit to save it for review.');
    } catch {
      setDraft('This draft could not be stored in the browser. Keep the tab open.');
    }
  }
  const complete = rubric.fields.every((item) => {
    const v = answers[item.key]?.trim() || '';
    return item.kind === 'number' ? /^-?\d{1,9}(?:\.\d{1,6})?$/.test(v) : v.length >= 20;
  });
  const changed =
    !last ||
    rubric.fields.some((item) => answers[item.key]?.trim() !== last.answers[item.key]?.trim());
  async function submit() {
    if (!editable || !complete || !attested || busy || !changed) return;
    setBusy(true);
    setMessage('');
    try {
      const result = await request(
        '',
        {
          action: 'submit',
          chapter: rubric.chapter,
          answers,
          learnerAttestation: true,
          previousAttemptId: last?.id ?? null,
        },
        accountId,
      );
      if (!result.success) throw Error('Please check whether your submission was saved.');
      try {
        sessionStorage.removeItem(key);
      } catch {
        /* The server has confirmed receipt. */
      }
      reload();
    } catch (e) {
      setMessage((e as Error).message);
      setBusy(false);
    }
  }
  return (
    <>
      <h4 className="text-xl font-bold">{rubric.title}</h4>
      <p>{rubric.scenario}</p>
      <WorkbookNarration
        text={[rubric.scenario, ...rubric.fields.map((f) => f.label + ' ' + (f.unit || ''))].join(
          '. ',
        )}
        title="Listen to the service case"
      />
      <details className="rounded-lg bg-slate-100 p-4" open={!last}>
        <summary className="cursor-pointer font-bold">
          How your instructor will grade each answer
        </summary>
        <p className="my-2">
          Each calculation must be correct. Your instructor must also verify every competency and
          review your reasoning before approval.
        </p>
        <ol className="ml-5 list-decimal space-y-2">
          {rubric.competencies.map((row) => (
            <li key={row.key}>{row.label}</li>
          ))}
        </ol>
      </details>
      {attempts.length > 0 && <History attempts={attempts} />}
      {last?.status === 'submitted' && (
        <p role="status">
          Submitted for instructor review. You can check this section for comments and correction
          requests.
        </p>
      )}
      {last?.status === 'revision_required' && (
        <p>
          Use the instructor’s comments to correct your work. Your earlier submission will remain
          available above.
        </p>
      )}
      {last?.status === 'rejected' && <p>Contact your instructor to discuss the decision.</p>}
      {(editable || readOnly || page.preview) && (
        <fieldset className="min-w-0 space-y-4" disabled={!editable || !ready || busy}>
          <legend className="font-bold">
            {editable
              ? last
                ? 'Correct your submission'
                : 'Your service record'
              : 'Instructor preview'}
          </legend>
          {rubric.fields.map((item) => (
            <label className="block" key={item.key}>
              <span className="font-semibold">
                {item.label}
                {item.unit ? ' (' + item.unit + ')' : ''}
              </span>
              {item.kind === 'number' ? (
                <input
                  inputMode="decimal"
                  maxLength={17}
                  className={field}
                  value={answers[item.key] ?? ''}
                  onChange={(e) => edit(item.key, e.target.value)}
                />
              ) : (
                <>
                  <textarea
                    rows={3}
                    className={field}
                    value={answers[item.key] ?? ''}
                    maxLength={2000}
                    onChange={(e) => edit(item.key, e.target.value)}
                  />
                  <span className="text-sm">
                    20–2,000 characters · {(answers[item.key] || '').trim().length} entered
                  </span>
                </>
              )}
            </label>
          ))}
          {editable && (
            <>
              <p role="status">{draft}</p>
              <label className="flex items-start gap-3">
                <input
                  type="checkbox"
                  className="mt-1 h-5 w-5 shrink-0"
                  checked={attested}
                  onChange={(e) => setAttested(e.target.checked)}
                />{' '}
                I completed this simulated case myself and confirm that the calculations,
                explanation and corrections are my own work.
              </label>
              {!complete ? (
                <p>Complete all explanations and enter each number without its unit.</p>
              ) : !changed ? (
                <p>Change the answers that need correction before resubmitting.</p>
              ) : null}
              <button
                type="button"
                className={button}
                onClick={() => void submit()}
                disabled={!complete || !changed || !attested || busy}
              >
                {busy ? 'Submitting…' : last ? 'Submit correction' : 'Submit for instructor review'}
              </button>
            </>
          )}
        </fieldset>
      )}
      {message && <p role="alert">{message}</p>}
      <button
        type="button"
        className="min-h-12 font-semibold underline"
        disabled={busy}
        onClick={reload}
      >
        Reload saved work
      </button>
    </>
  );
}

export default function HvacPracticalWork({
  chapter,
  readOnly = false,
}: {
  chapter: number;
  readOnly?: boolean;
}) {
  const [version, setVersion] = useState(0);
  const [page, setPage] = useState<Page>();
  const [error, setError] = useState('');
  const reload = () => {
    setPage(undefined);
    setError('');
    setVersion((v) => v + 1);
  };
  useEffect(() => {
    let active = true;
    request('?chapter=' + chapter)
      .then((data) => {
        if (data?.rubric?.chapter !== chapter || !Array.isArray(data?.attempts))
          throw Error('The chapter assignment could not be verified.');
        if (active) setPage(data);
      })
      .catch((err) => {
        if (active) setError(err.message);
      });
    return () => {
      active = false;
    };
  }, [chapter, version]);
  return (
    <section
      aria-label="Written practical"
      id={'hvac-written-' + chapter}
      tabIndex={-1}
      className="my-6 min-w-0 space-y-4 rounded-xl border border-teal-700 bg-white p-4 text-slate-950"
    >
      <h3 className="text-lg font-bold text-teal-900">Chapter {chapter} · Written practical</h3>
      <p>
        Submit this record separately from your study notes. Physical skills require a separate
        observed checkoff.{' '}
        {chapter === 8 &&
          'Your instructor must verify the inspection, measurement and disconnection on the trainer before Chapter 8 can be approved.'}
      </p>
      {error ? (
        <>
          <p role="alert">{error}</p>
          <button className={button} type="button" onClick={reload}>
            Retry
          </button>
        </>
      ) : page?.rubric.chapter === chapter ? (
        <Worksheet key={chapter + '-' + version} page={page} readOnly={readOnly} reload={reload} />
      ) : (
        <p role="status">Loading the saved service record…</p>
      )}
    </section>
  );
}

const observationCriteria = [
  {
    key: 'classification',
    title: 'Appliance Classification and Pre-Recovery Inspection',
    statement:
      'I observed the learner verify the factory hermetic data plate, identify the refrigerant, check equipment and container compatibility, and review the machine directions without improvising.',
  },
  {
    key: 'measurement',
    title: 'Target Selection and Calibrated Measurement',
    statement:
      'I observed the learner identify the applicable target (90% operating, 80% non-operating or the 4-inch vacuum benchmark), zero the scale and operate the equipment according to its directions.',
  },
  {
    key: 'disconnection',
    title: 'Safe Line Disconnection and Checkoff Retention',
    statement:
      'I observed the learner isolate the container valves, disconnect the lines safely without venting, verify the scale weight and retain a separate practical checkoff.',
  },
] as const;

function Assessment({ item, reload }: { item: Attempt; reload: () => void }) {
  const [comments, setComments] = useState('');
  const [marks, setMarks] = useState<Record<string, boolean>>({});
  const [observation, setObservation] = useState({
    classification: false,
    measurement: false,
    disconnection: false,
    observedOn: '',
    reference: '',
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const needsObservation = item.chapter === 8;
  const today = new Date().toISOString().slice(0, 10);
  const { observedOn, reference } = observation;
  const observationDate = new Date(observedOn + 'T00:00:00Z');
  const validDate =
    /^\d{4}-\d{2}-\d{2}$/.test(observedOn) &&
    !observedOn.startsWith('0000') &&
    observedOn <= today &&
    Number.isFinite(observationDate.valueOf()) &&
    observationDate.toISOString().slice(0, 10) === observedOn;
  const validReference = /^[A-Za-z0-9][A-Za-z0-9._/-]{3,79}$/.test(reference);
  const observed =
    validDate && validReference && observationCriteria.every(({ key }) => observation[key]);
  const eligible =
    (!needsObservation || observed) &&
    item.rubric.fields
      .filter((f) => f.kind === 'number')
      .every((f) => item.checks[f.key] === true) &&
    item.rubric.competencies.every((c) => marks[c.key] === true);
  async function decide(decision: string) {
    if (saving || comments.trim().length < 3 || (decision === 'approved' && !eligible)) return;
    setSaving(true);
    setError('');
    try {
      const competencyResults = Object.fromEntries(
        item.rubric.competencies.map((c) => [c.key, marks[c.key] === true]),
      );
      const result = await request('', {
        action: 'review',
        submissionId: item.id,
        decision,
        comments,
        competencyResults,
        ...(needsObservation && decision === 'approved' ? { observation } : {}),
      });
      if (!result.success) throw Error('Check the saved decision before retrying.');
      reload();
    } catch (e) {
      setError((e as Error).message);
      setSaving(false);
    }
  }
  return (
    <article className="my-6 space-y-4 rounded-xl border bg-white p-4">
      <h3 className="text-lg font-bold">{item.rubric.title}</h3>
      {item.learnerName && <p className="break-words font-bold">{item.learnerName}</p>}
      <p className="break-words">Learner reference {item.learnerId}</p>
      <p>{item.rubric.scenario}</p>
      <History attempts={[item, ...(item.history || [])]} />
      <fieldset className="space-y-3" disabled={saving}>
        <legend className="font-bold">Verify the written evidence against each criterion</legend>
        {item.rubric.competencies.map((c) => (
          <label className="flex items-start gap-2" key={c.key}>
            <input
              className="mt-1 h-5 w-5 shrink-0"
              type="checkbox"
              checked={!!marks[c.key]}
              onChange={(e) => setMarks({ ...marks, [c.key]: e.target.checked })}
            />
            {c.label}
          </label>
        ))}
      </fieldset>
      {needsObservation && (
        <fieldset
          className="min-w-0 space-y-3 rounded-lg border border-teal-700 p-4"
          disabled={saving}
        >
          <legend className="font-bold">Chapter 8 · Supervised equipment observation</legend>
          <p>
            Confirm only skills you personally observed during supervised equipment work. Keep the
            physical checkoff separate from the written submission. Approval requires all three
            observations, the date and the checkoff reference. This review awards no training hours.
          </p>
          {observationCriteria.map(({ key, title, statement }) => (
            <label key={key} className="flex items-start gap-2">
              <input
                className="mt-1 h-5 w-5 shrink-0"
                type="checkbox"
                checked={observation[key]}
                onChange={(e) => setObservation({ ...observation, [key]: e.target.checked })}
              />
              <span>
                <strong className="block">{title}</strong>
                {statement}
              </span>
            </label>
          ))}
          <label className="block">
            Observation date
            <input
              className={field}
              type="date"
              max={today}
              value={observedOn}
              aria-invalid={!!observedOn && !validDate}
              onChange={(e) => setObservation({ ...observation, observedOn: e.target.value })}
            />
          </label>
          {observedOn && !validDate && <p role="alert">Enter a valid date through today (UTC).</p>}
          <label className="block">
            Checkoff reference
            <input
              className={field + ' min-w-0'}
              type="text"
              value={reference}
              maxLength={80}
              autoComplete="off"
              aria-invalid={!!reference && !validReference}
              onChange={(e) => setObservation({ ...observation, reference: e.target.value })}
            />
          </label>
          <p className="text-sm" role={reference && !validReference ? 'alert' : undefined}>
            Enter 4–80 characters beginning with a letter or number. Use only letters, numbers,
            periods, underscores, slashes and hyphens. For example, LAB-1234.
          </p>
        </fieldset>
      )}
      <fieldset className="min-w-0 space-y-3" disabled={saving}>
        <legend className="font-bold">Instructor decision</legend>
        <label className="block">
          Comments and specific corrections required
          <textarea
            value={comments}
            className={field}
            rows={4}
            maxLength={4000}
            onChange={(e) => setComments(e.target.value)}
          />
        </label>
        <div className="flex flex-wrap gap-3">
          {[
            ['revision_required', 'Request correction'],
            [
              'approved',
              needsObservation
                ? 'Approve written work and observed skills'
                : 'Approve written work',
            ],
            ['rejected', 'Reject permanently'],
          ].map(([value, label]) => (
            <button
              key={value}
              type="button"
              className={button}
              disabled={comments.trim().length < 3 || (value === 'approved' && !eligible)}
              onClick={() => {
                if (
                  value !== 'rejected' ||
                  window.confirm(
                    'Reject this attempt and close resubmission? Choose Request correction to allow another attempt.',
                  )
                )
                  void decide(value);
              }}
            >
              {label}
            </button>
          ))}
        </div>
      </fieldset>
      {error && <p role="alert">{error}</p>}
    </article>
  );
}

export function HvacPracticalReviews() {
  const [reviewed, setReviewed] = useState(false);
  const [items, setItems] = useState<Attempt[]>();
  const [error, setError] = useState('');
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let active = true;
    request(reviewed ? '?queue=1&reviewed=1' : '?queue=1')
      .then((data) => {
        if (!Array.isArray(data?.submissions)) throw Error('Review queue unavailable.');
        if (active) {
          setItems(data.submissions);
          setError('');
        }
      })
      .catch((err) => {
        if (active) {
          setItems(undefined);
          setError(err.message);
        }
      });
    return () => {
      active = false;
    };
  }, [version, reviewed]);
  const reload = () => setVersion((v) => v + 1);
  return (
    <section aria-label="HVAC written reviews" className="my-8">
      <h2 className="text-xl font-bold">Written practical reviews</h2>
      <p className="my-2">
        Use the original and corrected records to assess the written work. Record observed equipment
        skills separately.
      </p>
      <button
        className={button + ' mr-4'}
        type="button"
        onClick={() => {
          setItems(undefined);
          setError('');
          setReviewed(!reviewed);
        }}
      >
        {reviewed ? 'Return to waiting submissions' : 'View reviewed work'}
      </button>
      {reviewed && (
        <p className="my-3">
          Review history is read-only. Each record includes previous instructor decisions for that
          student and chapter.
        </p>
      )}
      <button className="min-h-12 font-bold underline" type="button" onClick={reload}>
        Refresh assigned submissions
      </button>
      {error ? (
        <p role="alert">{error}</p>
      ) : !items ? (
        <p>Loading submissions…</p>
      ) : items.length ? (
        items.map((item) =>
          reviewed ? (
            <article key={item.id} className="my-5 space-y-3 rounded-xl border p-4">
              <h3 className="font-bold">{item.rubric.title}</h3>
              {item.learnerName && <p className="break-words font-bold">{item.learnerName}</p>}
              <p className="break-words">Learner reference {item.learnerId}</p>
              <History attempts={[item, ...(item.history || [])]} />
            </article>
          ) : (
            <Assessment key={item.id} item={item} reload={reload} />
          ),
        )
      ) : reviewed ? (
        <p>No reviewed work is available for your assigned group.</p>
      ) : (
        <p>No submissions are waiting in your assigned group.</p>
      )}
    </section>
  );
}
