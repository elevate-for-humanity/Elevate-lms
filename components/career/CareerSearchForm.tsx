import Link from 'next/link';
import { jobExperienceOptions, type CareerSearchFilters } from '@/lib/careers/job-feed-filters';
export function CareerSearchForm({ filters, action = '/lms/career' }: { filters: CareerSearchFilters; action?: string }) {
  const input = 'mt-1 min-h-12 w-full rounded-xl border border-slate-400 bg-white px-3 text-slate-950';
  return <form method="get" action={action} aria-label="Filter job opportunities" className="grid gap-4 rounded-2xl border bg-white p-5 sm:grid-cols-2">
    <label className="text-sm font-bold">Work location<input className={input} name="location" required maxLength={80} defaultValue={filters.location} placeholder="City, state or ZIP" /><span className="block text-xs font-normal">Local results only. No nationwide fallback when no local jobs match.</span></label>
    <label className="text-sm font-bold">Job or keywords<input className={input} name="query" maxLength={100} defaultValue={filters.query} placeholder="HVAC technician, apprentice…" /></label>
    <label className="text-sm font-bold">Experience<select className={input} name="experience" defaultValue={filters.experience ?? ''}><option value="">All experience levels</option>{Object.entries(jobExperienceOptions).map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label>
    <label className="text-sm font-bold">Pay period<select className={input} name="payPeriod" defaultValue={filters.payPeriod}><option value="hour">Per hour</option><option value="year">Per year</option></select></label>
    <label className="text-sm font-bold">Minimum pay ($)<input className={input} name="minPay" type="number" min="0.01" step="0.01" defaultValue={filters.minPay} /></label>
    <label className="text-sm font-bold">Maximum pay ($)<input className={input} name="maxPay" type="number" min="0.01" step="0.01" defaultValue={filters.maxPay} /></label>
    <p className="text-sm text-slate-600 sm:col-span-2">Pay filters match overlapping advertised ranges in the selected period. Jobs without a stated pay period are excluded when filtering pay. Experience is based on explicit posting details; unspecified does not mean no experience required.</p>
    {filters.minPay !== undefined && filters.maxPay !== undefined && filters.minPay > filters.maxPay ? <p role="alert" className="text-red-800">Minimum pay must not exceed maximum pay.</p> : null}
    <button className="min-h-12 rounded-xl bg-blue-700 px-5 font-bold text-white">Find matching jobs</button><Link href={action} className="flex min-h-12 items-center font-bold text-blue-800 underline">Clear filters</Link>
  </form>;
}
