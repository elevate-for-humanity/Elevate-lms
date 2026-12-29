'use client';
import { useState } from 'react';
import Link from 'next/link';
import { COSMETOLOGY_COURSE_LICENSE, cosmetologyLicenseTotal } from '@/lib/store/cosmetology-course-license';
export default function CosmetologySeatQuote({ available }: { available: boolean }) {
  const [seats, setSeats] = useState(1);
  const valid = Number.isSafeInteger(seats) && seats >= 1 && seats <= 1000;
  const total = valid ? cosmetologyLicenseTotal(seats) / 100 : null;
  return <section aria-label="Organization seat pricing" className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
    <p className="text-sm font-semibold uppercase tracking-widest text-teal-800">Organization license</p>
    <h2 className="mt-3 text-4xl font-bold">$275 <span className="text-base font-normal text-slate-600">per student</span></h2>
    <label htmlFor="student-seats" className="mt-6 block font-semibold">How many students?</label>
    <input id="student-seats" type="number" min={1} max={1000} step={1} value={seats || ''}
      onChange={(event) => setSeats(Number(event.target.value))}
      className="mt-2 min-h-12 w-full rounded-lg border border-slate-400 p-3" />
    <p aria-live="polite" className="my-5 text-xl font-semibold">{total === null ? 'Enter 1 to 1,000 students.' : total.toLocaleString('en-US', {style:'currency',currency:'USD'}) + ' course license total'}</p>
    {valid && available && <Link className="block rounded-lg bg-teal-800 px-5 py-3 text-center font-semibold text-white"
      href={'/store/cart?add=' + COSMETOLOGY_COURSE_LICENSE.slug}>
      Buy course seats · $275 per student</Link>}
    {valid && !available && <p role="status" className="rounded-lg border border-slate-300 p-4 font-semibold">Checkout is temporarily unavailable while the payment connection is verified. Please contact Elevate for purchase assistance.</p>}
    <p className="mt-4 text-sm leading-relaxed text-slate-600">Add the course to your cart, choose the number of student seats (up to 10 per order), and pay in full with PayPal. After payment is verified, the purchasing account opens the course from My Purchases.</p>
  </section>;
}
