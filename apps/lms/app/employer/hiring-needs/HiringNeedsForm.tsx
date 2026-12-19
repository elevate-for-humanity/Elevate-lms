'use client';
import { useActionState, useEffect, useState } from 'react';
import { saveHiringNeeds } from './actions';

export type HiringNeedsFields = {
  roles: string;
  locations: string;
  timeline: string;
  additionalInfo: string;
};

const fields: { name: keyof HiringNeedsFields; label: string; required: boolean }[] = [
  { name: 'roles', label: 'Positions or staff training needed', required: true },
  { name: 'locations', label: 'Worksite locations', required: true },
  { name: 'timeline', label: 'Hiring or training timeline', required: false },
  { name: 'additionalInfo', label: 'Additional information', required: false },
];

/** Controlled inputs preserve an employer's edits through client hydration
 * and mobile rerenders. The existing server action remains the only writer:
 * it enforces employer identity and validates persisted values. */
export function HiringNeedsForm({ initial, saved = false }: { initial: HiringNeedsFields; saved?: boolean }) {
  const [values, setValues] = useState(initial);
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  // A same-URL redirect can retain stale server props after the second save.
  // Use the values returned by the authorized, verified database write instead.
  type SaveResult = { receipt: HiringNeedsFields } | { error: true } | null;
  const [result, submit, pending] = useActionState<SaveResult, FormData>(async (_previous, form) => {
    try {
      return { receipt: await saveHiringNeeds(form) };
    } catch {
      return { error: true };
    }
  }, null);
  const baseline = result && 'receipt' in result ? result.receipt : initial;
  const dirty = fields.some(({ name }) => values[name].trim() !== baseline[name]);
  const confirmed = result ? 'receipt' in result : saved;
  return (
    <form action={submit} className="space-y-5 rounded-xl border bg-white p-5">
      {fields.map(({ name, label, required }) => (
        <label key={name} className="block font-semibold">
          {label}
          <textarea
            name={name}
            required={required}
            disabled={!ready || pending}
            maxLength={4000}
            value={values[name]}
            onChange={event => {
              // Read the DOM value during the event, before React can defer
              // the updater or restore the controlled textarea's old value.
              const value = event.currentTarget.value;
              setValues(previous => ({ ...previous, [name]: value }));
            }}
            rows={3}
            className="mt-2 block w-full rounded-lg border p-3 font-normal"
          />
        </label>
      ))}
      <SaveStatus saved={confirmed && !dirty} ready={ready} pending={pending} failed={Boolean(result && 'error' in result)} />
    </form>
  );
}

function SaveStatus({ saved, ready, pending, failed }: { saved: boolean; ready: boolean; pending: boolean; failed: boolean }) {
  return (
    <>
      {saved && !pending && (
        <p role="status" className="rounded-lg bg-green-50 p-4">
          Your hiring and training needs are saved.
        </p>
      )}
      {failed && !pending && <p role="alert">Hiring needs could not be saved or verified. Please retry.</p>}
      <button type="submit" disabled={!ready || pending} aria-busy={pending}
        className="rounded-lg bg-blue-700 px-5 py-3 font-semibold text-white disabled:opacity-60">
        {pending ? 'Saving hiring and training needs…' : 'Save hiring and training needs'}
      </button>
    </>
  );
}
