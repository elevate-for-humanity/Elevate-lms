'use client';

import Link from 'next/link';
import ParisAvatar from '@/components/paris/ParisAvatar';

/**
 * PARIS — Elevate's existing clone AI guide — walks the learner through the
 * career flow step by step (Elizabeth 2026-12-12: "find the AI and make
 * sure it walks the student through there so they don't be dumbfounded").
 * Same PARIS avatar/persona as the floating ParisChat; this is her guided
 * next-step instruction on each career page, not a parallel AI.
 */
export type CareerStep = 'credential' | 'resume' | 'zip' | 'jobs' | 'apply';

const STEPS: Array<{
  id: CareerStep;
  title: string;
  instruction: string;
  href: string;
  cta: string;
}> = [
  {
    id: 'credential',
    title: 'Step 1 — Upload your credential',
    instruction:
      "I'm PARIS, and I'll walk you through this. First, upload the credential you earned — a photo or PDF of your certificate or license. Pick your program, choose the file, and tap Upload credential. That tells employers what you're qualified to do.",
    href: '/lms/certification/upload',
    cta: 'Upload my credential',
  },
  {
    id: 'resume',
    title: 'Step 2 — Build your resume',
    instruction:
      'Next, your resume. Already have one? Upload it and I\'ll add everything in it onto your resume here — nothing you typed gets erased. No resume yet? No problem, I\'ll help you build a new one, one box at a time. Tap Save when you\'re done.',
    href: '/lms/resume-builder',
    cta: 'Build my resume',
  },
  {
    id: 'zip',
    title: 'Step 3 — Tell me your zip code',
    instruction:
      'Now type the zip code where you live in the box below and tap Find local jobs. I\'ll pull jobs near you first, so you\'re not looking at jobs across the country.',
    href: '/lms/career',
    cta: 'Go to the job feed',
  },
  {
    id: 'jobs',
    title: 'Step 4 — Look at your jobs',
    instruction:
      'These jobs match your credential and your area. Read the title, the pay, and where it is. When you see one you want, you\'re one tap from applying.',
    href: '/lms/career',
    cta: 'See my jobs',
  },
  {
    id: 'apply',
    title: 'Step 5 — Apply in one click',
    instruction:
      'Tap Apply with my resume on the job you want. It opens that employer\'s application with your resume ready to attach — finish their form and submit it there. Then come back and apply to the next one.',
    href: '/lms/career',
    cta: 'Apply to jobs',
  },
];

export function ParisCareerGuide({
  current,
  done = [],
}: {
  current: CareerStep;
  done?: CareerStep[];
}) {
  const step = STEPS.find((s) => s.id === current) ?? STEPS[0];
  return (
    <section
      aria-label="PARIS career guide"
      className="rounded-2xl border border-blue-200 bg-blue-50 p-5"
    >
      <div className="flex items-start gap-4">
        <ParisAvatar size={56} className="shrink-0 ring-2 ring-blue-300" />
        <div className="min-w-0">
          <p className="text-xs font-black uppercase tracking-widest text-blue-700">
            PARIS is guiding you
          </p>
          <h2 className="mt-1 text-lg font-black text-slate-950">{step.title}</h2>
          <p className="mt-1 text-sm text-slate-800">{step.instruction}</p>
          <ol className="mt-3 flex flex-wrap gap-2 text-xs font-bold">
            {STEPS.map((s, i) => (
              <li
                key={s.id}
                className={
                  s.id === current
                    ? 'rounded-full bg-blue-700 px-3 py-1 text-white'
                    : done.includes(s.id)
                      ? 'rounded-full bg-emerald-100 px-3 py-1 text-emerald-900'
                      : 'rounded-full bg-white px-3 py-1 text-slate-600'
                }
              >
                {i + 1}. {s.title.replace(/^Step \d+ — /, '')}
                {done.includes(s.id) ? ' — done' : ''}
              </li>
            ))}
          </ol>
          {current !== 'zip' && current !== 'jobs' && current !== 'apply' ? (
            <Link
              href={step.href}
              className="mt-4 inline-flex min-h-12 items-center rounded-xl bg-blue-700 px-5 py-3 font-black text-white"
            >
              {step.cta}
            </Link>
          ) : null}
          <p className="mt-3 text-xs text-slate-600">
            Stuck on anything? Tap the PARIS button on this page and ask me — I&apos;ll explain it
            in plain words.
          </p>
        </div>
      </div>
    </section>
  );
}
