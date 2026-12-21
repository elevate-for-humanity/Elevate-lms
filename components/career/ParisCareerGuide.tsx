'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import ParisAvatar from '@/components/paris/ParisAvatar';

/**
 * PARIS — Elevate's existing clone AI guide — walks the student through the
 * whole journey start to finish (Elizabeth 2026-12-12: "the AI should guide
 * them from start to finish: orientation, how to work the dashboard, their
 * email boxes, everything... so they don't be dumbfounded"). Same PARIS
 * avatar/persona as the floating ParisChat; plain instructions at each
 * step, resumable from real account state, never hard-blocking.
 */
export type CareerStep =
  | 'orientation' | 'dashboard' | 'email' | 'documents' | 'courses'
  | 'credential' | 'resume' | 'zip' | 'jobs' | 'apply';

const STEPS: Array<{ id: CareerStep; title: string; instruction: string; href: string; cta: string }> = [
  {
    id: 'orientation', title: 'Orientation',
    instruction: "I'm PARIS, and I'll walk you through everything, one step at a time. Start with orientation — it tells you what your program expects and how your training works. Read it, then tap the button at the bottom to say you understand.",
    href: '/lms/orientation', cta: 'Start orientation',
  },
  {
    id: 'dashboard', title: 'Your dashboard',
    instruction: 'This dashboard is your home base. Your class is here, your next step is always shown at the top, and the menu takes you everywhere else. Whenever you feel lost, come back here and look for the next step.',
    href: '/lms/dashboard', cta: 'Go to my dashboard',
  },
  {
    id: 'email', title: 'Your email box',
    instruction: 'This is your Elevate email box. Messages from your instructor and Elevate land here — check it every day you train. Tap a message to read it, and use Reply to answer. If a message asks you for something, do that thing, then reply that it is done.',
    href: '/communications/email', cta: 'Open my email',
  },
  {
    id: 'documents', title: 'Your documents',
    instruction: 'Upload the documents your program requests. A clear photo works if the form accepts it. Check the status after uploading and follow any review instructions.',
    href: '/lms/documents', cta: 'Upload my documents',
  },
  {
    id: 'courses', title: 'Your courses and workbook',
    instruction: 'Open your course and follow its next step. For an Elevate lesson, use the lesson page for video and any workbook questions. If a partner delivers your course, follow the provider instructions shown on your course page.',
    href: '/lms/courses', cta: 'Open my courses',
  },
  {
    id: 'credential', title: 'Upload your credential',
    instruction: 'When you pass your exam or earn your credential, upload it here — a photo or PDF of the certificate or license. Pick your program, choose the file, tap Upload credential. That tells employers what you are qualified to do.',
    href: '/lms/certification/upload', cta: 'Upload my credential',
  },
  {
    id: 'resume', title: 'Build your resume',
    instruction: "Next, your resume. Already have one? Upload it and I'll add everything in it onto your resume here — nothing you typed gets erased. No resume yet? No problem, build a new one in the boxes, one at a time. Tap Save when you're done.",
    href: '/lms/resume-builder', cta: 'Build my resume',
  },
  {
    id: 'zip', title: 'Your zip code',
    instruction: "Now type the zip code where you live in the box below and tap Find local jobs. I'll pull jobs near you first, so you're not looking at jobs across the country.",
    href: '/lms/career', cta: 'Go to the job feed',
  },
  {
    id: 'jobs', title: 'Your jobs',
    instruction: 'These jobs match your credential and your area. Read the title, the pay, and where it is. When you see one you want, you are one tap from applying.',
    href: '/lms/career', cta: 'See my jobs',
  },
  {
    id: 'apply', title: 'Apply for a job',
    instruction: "Choose Open application on the job you want. Attach your resume if the employer asks for it, then finish and submit the employer's form.",
    href: '/lms/career', cta: 'Apply to jobs',
  },
];

export function ParisCareerGuide({
  current,
  done = [],
  linkToCurrent = false,
}: {
  current: CareerStep;
  done?: CareerStep[];
  linkToCurrent?: boolean;
}) {
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    setHidden(localStorage.getItem(`paris-guide-hidden-${current}`) === '1');
  }, [current]);
  const currentIndex = STEPS.findIndex((step) => step.id === current);
  const nextStep = done.includes(current)
    ? STEPS.slice(currentIndex + 1).find((step) => !done.includes(step.id))
    : undefined;
  const step = nextStep ?? STEPS[currentIndex] ?? STEPS[0]!;
  const index = STEPS.indexOf(step);
  if (hidden) {
    return (
      <button
        type="button"
        onClick={() => { localStorage.removeItem(`paris-guide-hidden-${current}`); setHidden(false); }}
        className="inline-flex min-h-11 items-center gap-2 rounded-full border border-blue-300 bg-blue-50 px-4 py-2 text-sm font-bold text-blue-900"
      >
        <ParisAvatar size={24} /> PARIS, guide me
      </button>
    );
  }
  return (
    <section aria-label="PARIS student guide" className="rounded-2xl border border-blue-200 bg-blue-50 p-5">
      <div className="flex items-start gap-4">
        <ParisAvatar size={56} className="shrink-0 ring-2 ring-blue-300" />
        <div className="min-w-0">
          <p className="text-xs font-black uppercase tracking-widest text-blue-700">
            PARIS is guiding you · Step {index + 1} of {STEPS.length}
          </p>
          <h2 className="mt-1 text-lg font-black text-slate-950">{step.title}</h2>
          <p className="mt-1 text-sm text-slate-800">{step.instruction}</p>
          <ol className="mt-3 flex flex-wrap gap-2 text-xs font-bold">
            {STEPS.map((s, i) => (
              <li key={s.id} className={
                s.id === step.id
                  ? 'rounded-full bg-blue-700 px-3 py-1 text-white'
                  : done.includes(s.id)
                    ? 'rounded-full bg-emerald-100 px-3 py-1 text-emerald-900'
                    : 'rounded-full bg-white px-3 py-1 text-slate-600'
              }>
                <Link
                  href={s.href}
                  aria-current={s.id === step.id ? 'step' : undefined}
                  className="inline-flex min-h-11 items-center underline underline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4"
                >
                  {i + 1}. {s.title}{done.includes(s.id) ? ' — done' : ''}
                </Link>
              </li>
            ))}
          </ol>
          <div className="mt-4 flex flex-wrap items-center gap-4">
            {(nextStep || linkToCurrent) ? (
              <Link href={step.href} className="inline-flex min-h-12 items-center rounded-xl bg-blue-700 px-5 py-3 font-black text-white">
                {step.cta}
              </Link>
            ) : null}
            <button
              type="button"
              onClick={() => { localStorage.setItem(`paris-guide-hidden-${current}`, '1'); setHidden(true); }}
              className="text-sm font-bold text-slate-600 underline"
            >
              Hide for now
            </button>
          </div>
          <p className="mt-3 text-xs text-slate-600">
            Stuck on anything? Tap the PARIS button on this page and ask me — I&apos;ll explain it in plain words. Nothing here blocks you; come back to any step whenever you need it.
          </p>
        </div>
      </div>
    </section>
  );
}
