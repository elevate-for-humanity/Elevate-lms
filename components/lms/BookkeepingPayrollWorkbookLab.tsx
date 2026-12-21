'use client';

import { useId, useState } from 'react';
import ImmersiveLab from './ImmersiveLab';
import {
  PAYROLL_CASES, PAYROLL_STATIONS, payrollChecks, payrollStationComplete, payrollWorkpaper,
  type PayrollAnswers,
} from '@/lib/lms/bookkeeping-payroll-practice';

/** A workpaper editor for the already assigned Practice 1 payroll exercise.
 * No payroll provider, production financial record, or scoring API is used. */
export default function BookkeepingPayrollWorkbookLab({
  readOnly, visible = true, onRecord,
}: { readOnly: boolean; visible?: boolean; onRecord: (workpaper: string) => Promise<boolean> }) {
  const prefix = useId();
  const [caseIndex, setCaseIndex] = useState(0);
  const [cases, setCases] = useState<Record<number, PayrollAnswers>>({});
  const [checked, setChecked] = useState(false);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState('');
  const task = PAYROLL_CASES[caseIndex];
  const answers = cases[caseIndex] ?? {};
  const workpaper = payrollWorkpaper(task, answers);
  const checks = checked ? payrollChecks(task, answers) : [];
  // Keep the register state when a learner moves between screens of this
  // chapter, but unmount the inactive WebGL surface to conserve resources.
  if (!visible) return null;
  return <section aria-label="Payroll practice workpaper" className="my-6 space-y-4 rounded-xl border border-slate-300 bg-slate-50 p-4">
    <h4 className="text-lg font-bold">Payroll office workpaper</h4>
    <p>Work the assigned payroll register, journal and later settlements. Every amount is fictional and supplied by the lesson, not a current payroll rate. Use your existing Practice 1 answer for your explanation and form purposes. Add your workpaper to Practice 1 before leaving this chapter.</p>
    <label className="block font-semibold">Payroll case
      <select className="mt-1 block min-h-12 w-full rounded border border-slate-500 bg-white p-2" value={caseIndex} disabled={saving} onChange={event => {
        setCaseIndex(Number(event.target.value)); setChecked(false); setStatus('');
      }}>
        {PAYROLL_CASES.map((item, index) => <option value={index} key={item.title}>{item.title}</option>)}
      </select>
    </label>
    <dl className="grid gap-2 rounded-lg border border-slate-300 bg-white p-3 sm:grid-cols-3">
      <div><dt>Gross wages</dt><dd className="font-bold">${task.gross.toLocaleString('en-US')}</dd></div>
      <div><dt>Employee deductions</dt><dd className="font-bold">${task.deductions.toLocaleString('en-US')}</dd></div>
      <div><dt>Employer taxes</dt><dd className="font-bold">${task.employerTaxes.toLocaleString('en-US')}</dd></div>
    </dl>
    <ImmersiveLab environment="accounting" stations={PAYROLL_STATIONS.map(station => ({
      id: station.id, title: station.title, model: station.model,
      complete: payrollStationComplete(station, answers),
      evidence: station.fields.map(field => ({ id: field.id, title: field.label })),
    }))} onSelect={(id, evidenceId) => {
      const target = document.getElementById(`${prefix}-${id}${evidenceId ? '-' + evidenceId : ''}`);
      target?.focus(); target?.scrollIntoView?.({ block: 'nearest' });
    }}>{active => <div className="space-y-4">
      {PAYROLL_STATIONS.map(station => <fieldset key={station.id} id={`${prefix}-${station.id}`} tabIndex={-1}
        hidden={active !== null && active !== station.id} className="rounded-lg border border-slate-300 bg-white p-4">
        <legend className="px-1 font-bold">{station.title}</legend>
        {station.id === 'journal' && <p>Accrue wages before paying. Keep the employer tax entry separate.</p>}
        {station.id === 'payment' && <p>Pay net wages, then remit both liability balances in full. Do not record a second expense.</p>}
        <div className="grid gap-3 sm:grid-cols-2">
          {station.fields.map(field => <label key={field.id} className="block text-sm font-semibold">{field.label} ($)
            <input type="number" inputMode="decimal" min={0} step="0.01" disabled={saving}
              id={`${prefix}-${station.id}-${field.id}`} value={answers[field.id] ?? ''}
              className="mt-1 block min-h-12 w-full rounded border border-slate-500 p-2"
              onChange={event => {
                const value = event.target.value;
                setCases(previous => ({ ...previous, [caseIndex]: { ...previous[caseIndex], [field.id]: value } }));
                setChecked(false); setStatus('');
              }}/>
          </label>)}
        </div>
      </fieldset>)}
    </div>}</ImmersiveLab>
    <button type="button" disabled={!workpaper || saving} onClick={() => setChecked(true)}
      className="min-h-12 rounded-lg bg-slate-900 px-4 py-2 font-bold text-white disabled:opacity-50">Check payroll workpaper</button>
    {checked && <div role="status" className="space-y-2 rounded border border-slate-300 bg-white p-3">
      <p className="font-bold">{checks.every(check => check.matches) ? 'The figures reconcile to the source register.' : 'Review the amounts that do not reconcile to the source register.'}</p>
      <ul className="space-y-1 text-sm">{checks.map(check => <li key={check.id}>{check.label}: {check.matches ? 'Matches' : 'Check this amount'}</li>)}</ul>
      <p>This arithmetic check is not a course grade or instructor approval.</p>
    </div>}
    <button type="button" disabled={readOnly || !workpaper || saving} onClick={async () => {
      if (!workpaper || readOnly || saving) return;
      setSaving(true); setStatus('Saving workpaper…');
      try { setStatus(await onRecord(workpaper) ? 'Workpaper saved in Practice 1.' : 'Workpaper could not be saved. Review the workbook save status, then retry.'); }
      catch { setStatus('Workpaper could not be saved. Review the workbook save status, then retry.'); }
      finally { setSaving(false); }
    }} className="ml-0 min-h-12 rounded-lg border border-slate-700 bg-white px-4 py-2 font-bold disabled:opacity-50 sm:ml-3">Add workpaper to Practice 1</button>
    {status && <p role="status">{status}</p>}
  </section>;
}
