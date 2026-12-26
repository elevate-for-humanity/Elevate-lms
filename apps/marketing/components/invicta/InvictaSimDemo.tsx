'use client';

/**
 * "Try it out for free" — the interactive Invicta simulation
 * (owner directive, Dec 26, 2026). The visitor picks or describes a
 * job, then WORKS it with the crew: the run pauses for their calls —
 * approve PARIS's plan (or change direction), pick the look, answer
 * ELLIE's one question — and every choice lands on the finished
 * package. The 3D studio floor is react-three-fiber
 * (InvictaSimScene, lazy-loaded, no SSR), reusing the platform's
 * HVAC simulation shell patterns and geometry primitives.
 *
 * Honest by construction: it is labeled a simulation everywhere it
 * matters. Nothing is submitted anywhere — the visitor's job text
 * and choices travel into the app only when they tap the trial
 * button, carried in the link as their first trial job.
 */

import { Component, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import dynamic from 'next/dynamic';
import Image from 'next/image';
import { AlertTriangle, ArrowRight, CheckCircle2, Download, Pause, Play, RotateCcw } from 'lucide-react';
import type { SimPalette, SimStation } from './InvictaSimScene';

const SimScene = dynamic(() => import('./InvictaSimScene'), {
  ssr: false,
  loading: () => (
    <div className="relative flex h-full min-h-[320px] items-center justify-center overflow-hidden bg-slate-950">
      <Image
        src="/images/invicta/invicta-commercial-first-frame.jpg"
        alt=""
        fill
        className="object-cover opacity-40"
        sizes="(max-width: 1024px) 100vw, 60vw"
      />
      <p role="status" className="relative rounded-full bg-slate-950/85 px-4 py-2 text-sm font-bold text-amber-300 ring-1 ring-amber-500/40">
        Loading the 3D studio…
      </p>
    </div>
  ),
});

class SceneBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (this.state.failed) {
      return (
        <div className="flex h-full min-h-[320px] items-center justify-center bg-slate-950 px-6 text-center">
          <p className="max-w-sm text-sm leading-6 text-slate-300">
            The 3D floor could not start on this device — the simulation still runs in the
            panel beside it: pick a job, make the calls, watch the steps.
          </p>
        </div>
      );
    }
    return this.props.children;
  }
}

/* ------------------------------------------------------------------ */
/* Job content — plans, code walls, checks and ELLIE's question per    */
/* job kind. Sample jobs are demonstrations; a visitor's own words     */
/* run on the generic set. Nothing here invents product facts.         */
/* ------------------------------------------------------------------ */

type JobKind = 'bakery' | 'checkout' | 'salon' | 'custom';

type JobContent = {
  plan: string[];
  approaches: { id: string; label: string; detail: string }[];
  code: string[];
  checks: string[];
  flagIndex: number;
  flagNote: string;
  fixNote: string;
  ellieQuestion: string;
  ellieAnswers: { label: string; resultLine: string }[];
};

const JOB_CONTENT: Record<JobKind, JobContent> = {
  bakery: {
    plan: [
      'One page: hero, today’s menu, visit info',
      'Real photo slots for the case and the oven',
      'Tap-to-call and directions up top',
    ],
    approaches: [
      { id: 'a', label: 'One clean page', detail: 'Fast, focused, easy to update' },
      { id: 'b', label: 'Page + order-ahead', detail: 'Regulars can reserve a loaf for pickup' },
    ],
    code: [
      'page.title = "Customer One Bakery — fresh at 7am"',
      '<Hero photo="case-morning.jpg" headline="Baked at dawn." />',
      '<Menu items={todaysBakes} prices={menuPrices} />',
      '<Hours open="Tue–Sun · 7:00–15:00" />',
      '<CallButton number={bakery.phone} sticky />',
      'seo.setDescription("Neighborhood bakery — sourdough, croissants, seasonal pies.")',
      'publish(target = yourWorkspace)',
    ],
    checks: [
      'Page builds clean',
      'Menu prices match the plan',
      'Phone layout holds',
      'Tap-to-call dials the right number',
    ],
    flagIndex: 1,
    flagNote: 'Flagged: the croissant price came from an old draft menu',
    fixNote: 'PARIS traced it to the stale menu file and fixed the source — not the symptom',
    ellieQuestion: 'One quick thing before we hand it over — what should the big button on the page do?',
    ellieAnswers: [
      { label: 'Call the bakery', resultLine: 'Big button: tap-to-call the bakery' },
      { label: 'Show today’s menu', resultLine: 'Big button: jumps straight to today’s menu' },
      { label: 'Order ahead for pickup', resultLine: 'Big button: order ahead for pickup' },
    ],
  },
  checkout: {
    plan: [
      'Reproduce the double charge first — no guessing',
      'Trace the payment flow to the one faulty step',
      'Fix the source, then re-run the whole checkout',
    ],
    approaches: [
      { id: 'a', label: 'Surgical fix', detail: 'Change only the faulty step — nothing else moves' },
      { id: 'b', label: 'Fix + guardrail', detail: 'Also add a duplicate-charge guard so it cannot recur' },
    ],
    code: [
      'test("double charge repro", () => submitPaymentTwice())',
      'trace: cart → confirm → charge — retry re-enters charge()',
      'chargeOnce = idempotent(charge, key = order.id)',
      'if (alreadyCharged(order.id)) return receipt',
      'tests: payments.spec — 14 passing',
      'publish(target = yourWorkspace)',
    ],
    checks: [
      'Double charge reproduced before the fix',
      'Root cause found — not patched over',
      'Full checkout re-run clean',
      'Refund list drafted for affected orders',
    ],
    flagIndex: 2,
    flagNote: 'Flagged: one retry path still re-enters the charge',
    fixNote: 'PARIS fixed the retry at its source and re-ran the whole checkout',
    ellieQuestion: 'While ZORA re-runs the checkout — what should customers who were double-charged get first?',
    ellieAnswers: [
      { label: 'Automatic refund', resultLine: 'Affected customers: automatic refunds — no form to fill' },
      { label: 'A personal email first', resultLine: 'Affected customers: a personal email before the refund lands' },
      { label: 'Refund plus a credit', resultLine: 'Affected customers: refund plus a goodwill credit' },
    ],
  },
  salon: {
    plan: [
      'Booking page linked from your salon site',
      'Services with real durations and prices',
      'Confirmation text to the client, reminder before the visit',
    ],
    approaches: [
      { id: 'a', label: 'Book now, pay at the chair', detail: 'Reserve in seconds — no card up front' },
      { id: 'b', label: 'Book with a deposit', detail: 'Holds the slot — fewer no-shows' },
    ],
    code: [
      '<BookingPage services={salon.services} />',
      'slot.duration = service.minutes — no double-booking',
      '<StylistPicker chairs={salon.chairs} />',
      'confirm.sendText(client, "Booked — see you Tuesday 10:30")',
      'reminder.schedule(visit, minus = "2 hours")',
      'publish(target = yourWorkspace)',
    ],
    checks: [
      'Booking page builds clean',
      'No two clients can take the same slot',
      'Confirmation text sends',
      'Phone layout holds',
    ],
    flagIndex: 1,
    flagNote: 'Flagged: two chairs are sharing one calendar',
    fixNote: 'PARIS split the calendars at the source and re-checked every slot',
    ellieQuestion: 'Almost done — what should a client see right after booking?',
    ellieAnswers: [
      { label: 'Thank-you + directions', resultLine: 'After booking: thank-you with directions to the salon' },
      { label: 'A text confirmation', resultLine: 'After booking: instant text confirmation' },
      { label: 'Both, plus a reminder', resultLine: 'After booking: thank-you, text, and a reminder before the visit' },
    ],
  },
  custom: {
    plan: [
      'PARIS reads your words and scopes the job',
      'Build in your workspace, in the open',
      'ZORA verifies before anything ships',
    ],
    approaches: [
      { id: 'a', label: 'Straight at it', detail: 'Build exactly what you described' },
      { id: 'b', label: 'Build + one upgrade', detail: 'PARIS adds the one thing jobs like this usually miss' },
    ],
    code: [
      'job.read("your words, as written")',
      'plan.scope(job) — steps written to the run ledger',
      '<Build target={yourWorkspace} />',
      'checks.run(all) — nothing ships unverified',
      'publish(target = yourWorkspace)',
    ],
    checks: [
      'Builds clean',
      'Matches what you asked for',
      'Phone layout holds',
      'Nothing extra added without asking',
    ],
    flagIndex: 1,
    flagNote: 'Flagged: one section drifted from your words',
    fixNote: 'PARIS took it back to your wording at the source',
    ellieQuestion: 'One quick thing — what matters most on this job?',
    ellieAnswers: [
      { label: 'Speed — get it live', resultLine: 'Priority noted: speed to live' },
      { label: 'The look — premium feel', resultLine: 'Priority noted: a premium look above all' },
      { label: 'Simple to update', resultLine: 'Priority noted: easy for you to update' },
    ],
  },
};

const SAMPLE_JOBS: { kind: JobKind; label: string }[] = [
  { kind: 'bakery', label: 'Build my bakery a one-page website' },
  { kind: 'checkout', label: 'Fix a checkout that double-charges customers' },
  { kind: 'salon', label: 'Add a booking page to my salon site' },
];

const PALETTES: { id: string; name: string; detail: string; sim: SimPalette; swatch: string }[] = [
  {
    id: 'warm',
    name: 'Warm & welcoming',
    detail: 'Cream and amber — friendly, handmade feel',
    sim: { hero: '#f59e0b', band: '#fef3c7', accent: '#b45309' },
    swatch: 'linear-gradient(120deg,#fef3c7 0%,#f59e0b 55%,#b45309 100%)',
  },
  {
    id: 'midnight',
    name: 'Midnight premium',
    detail: 'Black and gold — sharp, high-end feel',
    sim: { hero: '#111827', band: '#fbbf24', accent: '#f59e0b' },
    swatch: 'linear-gradient(120deg,#030712 0%,#111827 55%,#f59e0b 130%)',
  },
];

/* ------------------------------------------------------------------ */
/* Run phases. Timed phases advance on a phase clock; decision phases  */
/* wait for the visitor. No timed stretch runs past ~6 seconds         */
/* without visible progress.                                           */
/* ------------------------------------------------------------------ */

type Phase =
  | 'idle'
  | 'intake'
  | 'plan'
  | 'plan-decision'
  | 'build'
  | 'design-decision'
  | 'checks'
  | 'question-decision'
  | 'polish'
  | 'deliver'
  | 'done';

const PHASE_SECONDS: Partial<Record<Phase, number>> = {
  intake: 2.6,
  plan: 3.0,
  build: 5.4,
  checks: 6.8,
  polish: 3.0,
  deliver: 2.4,
};

const NEXT_PHASE: Partial<Record<Phase, Phase>> = {
  intake: 'plan',
  plan: 'plan-decision',
  build: 'design-decision',
  checks: 'question-decision',
  polish: 'deliver',
  deliver: 'done',
};

const PHASE_STATION: Record<Phase, SimStation> = {
  idle: 'desk',
  intake: 'ellie',
  plan: 'paris',
  'plan-decision': 'paris',
  build: 'paris',
  'design-decision': 'paris',
  checks: 'zora',
  'question-decision': 'ellie',
  polish: 'lizzy',
  deliver: 'workspace',
  done: 'workspace',
};

const PHASE_NARRATION: Partial<Record<Phase, string>> = {
  intake: 'ELLIE logged your job and handed the ticket to PARIS.',
  plan: 'PARIS read the job and wrote a plan.',
  build: 'PARIS is building in the workspace — watch the code wall.',
  checks: 'ZORA is checking the work — nothing ships on PARIS’s say-so.',
  polish: 'LIZZY is polishing the words and prepping the handoff.',
  deliver: 'Shipping the finished package to your workspace…',
  done: 'Verified live in your workspace.',
};

const DECISION_PHASES: Phase[] = ['plan-decision', 'design-decision', 'question-decision'];

export function InvictaSimDemo() {
  const [jobKind, setJobKind] = useState<JobKind>('bakery');
  const [jobText, setJobText] = useState<string>(SAMPLE_JOBS[0].label);
  const [customText, setCustomText] = useState('');
  const [phase, setPhase] = useState<Phase>('idle');
  const [phaseTime, setPhaseTime] = useState(0);
  const [paused, setPaused] = useState(false);
  const [log, setLog] = useState<string[]>([]);
  const [changingPlan, setChangingPlan] = useState(false);
  const [approachLabel, setApproachLabel] = useState<string | null>(null);
  const [palette, setPalette] = useState<(typeof PALETTES)[number] | null>(null);
  const [ellieLine, setEllieLine] = useState<string | null>(null);
  const [reducedMotion, setReducedMotion] = useState(false);
  const phaseRef = useRef(phase);
  phaseRef.current = phase;

  const content = JOB_CONTENT[jobKind];
  const running = phase !== 'idle' && phase !== 'done';
  const isDecision = DECISION_PHASES.includes(phase);
  const animating = running && !paused && !isDecision;

  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setReducedMotion(mq.matches);
    const onChange = (event: MediaQueryListEvent) => setReducedMotion(event.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const pushLog = useCallback((line: string) => {
    setLog((prev) => [...prev.slice(-4), line]);
  }, []);

  const enterPhase = useCallback(
    (next: Phase) => {
      setPhase(next);
      setPhaseTime(0);
      const narration = PHASE_NARRATION[next];
      if (narration) pushLog(narration);
    },
    [pushLog],
  );

  // Phase clock — advances timed phases; decision phases never advance
  // on their own, so the crew genuinely waits for the visitor.
  useEffect(() => {
    if (!animating) return;
    const duration = PHASE_SECONDS[phase];
    if (!duration) return;
    const timer = setInterval(() => {
      setPhaseTime((t) => {
        const next = t + 0.1;
        if (next >= duration) {
          const following = NEXT_PHASE[phaseRef.current];
          if (following) {
            // Defer the phase change out of the state updater.
            setTimeout(() => enterPhase(following), 0);
          }
          return duration;
        }
        return next;
      });
    }, 100);
    return () => clearInterval(timer);
  }, [animating, phase, enterPhase]);

  // ZORA's flag + root-cause fix, narrated as it happens.
  const flagAt = 0.7 + content.flagIndex * 0.95;
  const fixAt = flagAt + 1.5;
  useEffect(() => {
    if (phase !== 'checks' || paused) return;
    if (phaseTime >= flagAt && phaseTime < flagAt + 0.15) pushLog(content.flagNote + '.');
    if (phaseTime >= fixAt && phaseTime < fixAt + 0.15) pushLog(content.fixNote + '.');
  }, [phase, phaseTime, paused, flagAt, fixAt, content, pushLog]);

  const startRun = useCallback(() => {
    const text = jobKind === 'custom' ? customText.trim() : jobText;
    if (!text) return;
    if (jobKind === 'custom') setJobText(text);
    setApproachLabel(null);
    setPalette(null);
    setEllieLine(null);
    setChangingPlan(false);
    setPaused(false);
    setLog([`Your job: “${text}”`]);
    enterPhase('intake');
  }, [jobKind, jobText, customText, enterPhase]);

  const reset = useCallback(() => {
    setPhase('idle');
    setPhaseTime(0);
    setPaused(false);
    setLog([]);
    setChangingPlan(false);
    setApproachLabel(null);
    setPalette(null);
    setEllieLine(null);
  }, []);

  const pickSample = (kind: JobKind, label: string) => {
    if (running) return;
    setJobKind(kind);
    setJobText(label);
  };

  const pickCustom = () => {
    if (running) return;
    setJobKind('custom');
  };

  const approvePlan = () => {
    setApproachLabel('PARIS’s plan, as written');
    pushLog('You approved PARIS’s plan — building starts.');
    enterPhase('build');
  };

  const chooseApproach = (approach: (typeof content.approaches)[number]) => {
    setApproachLabel(`${approach.label} — ${approach.detail.toLowerCase()}`);
    pushLog(`You changed direction: ${approach.label.toLowerCase()} — ${approach.detail.toLowerCase()}.`);
    setChangingPlan(false);
    enterPhase('build');
  };

  const choosePalette = (pick: (typeof PALETTES)[number]) => {
    setPalette(pick);
    pushLog(`You picked the look: ${pick.name.toLowerCase()} — watch the preview re-skin on the studio floor.`);
    enterPhase('checks');
  };

  const answerEllie = (answer: (typeof content.ellieAnswers)[number]) => {
    setEllieLine(answer.resultLine);
    pushLog(`You told ELLIE: “${answer.label}.” It is on the package.`);
    enterPhase('polish');
  };

  /* Derived per-phase progress */
  const planShown = phase === 'plan' || phase === 'plan-decision'
    ? Math.min(content.plan.length, Math.floor((phaseTime - 0.5) / 0.7) + 1)
    : content.plan.length;
  const codeShown = Math.min(content.code.length, Math.max(0, Math.floor((phaseTime - 0.4) / 0.62) + 1));
  const checkState = (index: number): 'waiting' | 'running' | 'flagged' | 'passed' => {
    const appear = 0.7 + index * 0.95 + (index > content.flagIndex ? 1.5 : 0);
    if (phaseTime < appear) return 'waiting';
    if (index === content.flagIndex) {
      if (phaseTime < flagAt + 0.7) return 'running';
      if (phaseTime < fixAt) return 'flagged';
      if (phaseTime < fixAt + 0.7) return 'running';
      return 'passed';
    }
    return phaseTime >= appear + 0.4 ? 'passed' : 'running';
  };

  const builtYourWay = [
    approachLabel ? `Direction: ${approachLabel}` : null,
    palette ? `Look: ${palette.name}` : null,
    ellieLine,
  ].filter((line): line is string => Boolean(line));

  const trialJobText =
    builtYourWay.length > 0
      ? `${jobText} (From my simulation — ${builtYourWay.join('; ')})`
      : jobText;
  const trialHref = `/apps/invicta/studio?trial_job=${encodeURIComponent(trialJobText)}&source=sim`;

  const station = PHASE_STATION[phase];

  return (
    <div>
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        {/* 3D studio floor */}
        <div className="relative overflow-hidden rounded-3xl ring-1 ring-amber-500/30">
          <div className="h-[340px] sm:h-[420px]">
            <SceneBoundary>
              <SimScene
                station={station}
                palette={palette?.sim ?? null}
                animating={animating}
                delivered={phase === 'done'}
                reducedMotion={reducedMotion}
              />
            </SceneBoundary>
          </div>
          {isDecision && (
            <p className="absolute left-3 top-3 animate-pulse rounded-full bg-amber-500 px-3 py-1.5 text-xs font-black text-slate-950 shadow-lg">
              The crew is waiting on you — make the call in the panel
            </p>
          )}
          {phase === 'done' && (
            <p className="absolute left-3 top-3 rounded-full bg-emerald-400 px-3 py-1.5 text-xs font-black text-emerald-950 shadow-lg">
              Verified live in your workspace
            </p>
          )}
        </div>

        {/* Control panel */}
        <section className="rounded-3xl border border-slate-700 bg-slate-900 p-5 text-left sm:p-6" aria-label="Simulation controls">
          {phase === 'idle' && (
            <>
              <h3 className="text-lg font-black text-white">Pick a job — or describe yours</h3>
              <div className="mt-4 space-y-2">
                {SAMPLE_JOBS.map((job) => (
                  <button
                    key={job.kind}
                    type="button"
                    onClick={() => pickSample(job.kind, job.label)}
                    aria-pressed={jobKind === job.kind}
                    className={`w-full rounded-xl border px-4 py-3 text-left text-sm font-bold transition ${
                      jobKind === job.kind
                        ? 'border-amber-400 bg-amber-500/15 text-amber-200'
                        : 'border-slate-600 bg-slate-800 text-slate-200 hover:border-slate-400'
                    }`}
                  >
                    {job.label}
                  </button>
                ))}
              </div>
              <label className="mt-4 block">
                <span className="text-xs font-black uppercase tracking-widest text-slate-400">
                  Or describe yours in your own words
                </span>
                <input
                  type="text"
                  value={customText}
                  maxLength={140}
                  onFocus={pickCustom}
                  onChange={(event) => {
                    setCustomText(event.target.value);
                    setJobKind('custom');
                  }}
                  placeholder="e.g. Build a page where my dog-grooming clients can rebook"
                  className={`mt-2 w-full rounded-xl border px-4 py-3 text-sm text-white placeholder:text-slate-500 ${
                    jobKind === 'custom'
                      ? 'border-amber-400 bg-amber-500/10'
                      : 'border-slate-600 bg-slate-800'
                  }`}
                />
              </label>
              <button
                type="button"
                onClick={startRun}
                disabled={jobKind === 'custom' && customText.trim().length === 0}
                className="mt-5 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-amber-500 px-5 py-3.5 text-base font-black text-slate-950 hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Play className="h-5 w-5" aria-hidden="true" />
                Run the job
              </button>
              <p className="mt-3 text-xs leading-5 text-slate-400">
                A standard Invicta job costs 2 credits in the app. This simulation is free and
                submits nothing.
              </p>
            </>
          )}

          {running && (
            <>
              <div className="flex items-center justify-between gap-3">
                <h3 className="min-w-0 truncate text-base font-black text-white" title={jobText}>
                  {jobText}
                </h3>
                <div className="flex shrink-0 gap-2">
                  {!isDecision && (
                    <button
                      type="button"
                      onClick={() => setPaused((p) => !p)}
                      aria-label={paused ? 'Resume the simulation' : 'Pause the simulation'}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-500 px-3 py-1.5 text-xs font-bold text-slate-200 hover:bg-slate-800"
                    >
                      {paused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
                      {paused ? 'Resume' : 'Pause'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={reset}
                    aria-label="Reset the simulation"
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-500 px-3 py-1.5 text-xs font-bold text-slate-200 hover:bg-slate-800"
                  >
                    <RotateCcw className="h-3.5 w-3.5" /> Reset
                  </button>
                </div>
              </div>

              {/* Narration log */}
              <div aria-live="polite" className="mt-4 space-y-1.5">
                {log.map((line, i) => (
                  <p key={`${i}-${line}`} className={`text-sm leading-6 ${i === log.length - 1 ? 'font-semibold text-slate-100' : 'text-slate-400'}`}>
                    {line}
                  </p>
                ))}
              </div>

              {/* Plan (visible while PARIS plans, and at the approval pause) */}
              {(phase === 'plan' || phase === 'plan-decision') && (
                <ol className="mt-4 space-y-2">
                  {content.plan.slice(0, Math.max(0, planShown)).map((line) => (
                    <li key={line} className="flex items-start gap-2 text-sm text-slate-200">
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" aria-hidden="true" />
                      {line}
                    </li>
                  ))}
                </ol>
              )}

              {/* Decision A — approve the plan, or change direction */}
              {phase === 'plan-decision' && !changingPlan && (
                <div className="mt-5 rounded-2xl border border-amber-500/50 bg-amber-500/10 p-4">
                  <p className="text-sm font-black text-amber-200">PARIS is holding for your call. Approve the plan?</p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button type="button" onClick={approvePlan} className="rounded-lg bg-amber-500 px-4 py-2.5 text-sm font-black text-slate-950 hover:bg-amber-400">
                      Approve — build it
                    </button>
                    <button type="button" onClick={() => setChangingPlan(true)} className="rounded-lg border border-amber-400/70 px-4 py-2.5 text-sm font-bold text-amber-200 hover:bg-amber-500/10">
                      Change direction
                    </button>
                  </div>
                </div>
              )}
              {phase === 'plan-decision' && changingPlan && (
                <div className="mt-5 rounded-2xl border border-amber-500/50 bg-amber-500/10 p-4">
                  <p className="text-sm font-black text-amber-200">Pick the direction — the run follows your pick:</p>
                  <div className="mt-3 space-y-2">
                    {content.approaches.map((approach) => (
                      <button
                        key={approach.id}
                        type="button"
                        onClick={() => chooseApproach(approach)}
                        className="w-full rounded-xl border border-slate-500 bg-slate-900 px-4 py-3 text-left hover:border-amber-400"
                      >
                        <span className="block text-sm font-black text-white">{approach.label}</span>
                        <span className="mt-0.5 block text-xs leading-5 text-slate-300">{approach.detail}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Code wall while PARIS builds */}
              {phase === 'build' && (
                <div className="mt-4 overflow-hidden rounded-2xl border border-slate-700 bg-black">
                  <p className="border-b border-slate-800 px-4 py-2 text-xs font-black uppercase tracking-widest text-slate-400">
                    PARIS — code wall
                  </p>
                  <pre className="overflow-x-auto px-4 py-3 text-[13px] leading-6 text-emerald-300">
                    {content.code.slice(0, codeShown).join('\n')}
                    {codeShown < content.code.length ? '\n▌' : ''}
                  </pre>
                </div>
              )}

              {/* Decision B — pick the look; the floor preview re-skins */}
              {phase === 'design-decision' && (
                <div className="mt-5 rounded-2xl border border-amber-500/50 bg-amber-500/10 p-4">
                  <p className="text-sm font-black text-amber-200">Two directions for the look — pick one and watch the preview on the studio floor change:</p>
                  <div className="mt-3 grid gap-2 sm:grid-cols-2">
                    {PALETTES.map((pick) => (
                      <button
                        key={pick.id}
                        type="button"
                        onClick={() => choosePalette(pick)}
                        className="overflow-hidden rounded-xl border border-slate-500 text-left hover:border-amber-400"
                      >
                        <span className="block h-14" style={{ background: pick.swatch }} aria-hidden="true" />
                        <span className="block bg-slate-900 px-3 py-2.5">
                          <span className="block text-sm font-black text-white">{pick.name}</span>
                          <span className="mt-0.5 block text-xs leading-5 text-slate-300">{pick.detail}</span>
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* ZORA's checks */}
              {phase === 'checks' && (
                <ol className="mt-4 space-y-2">
                  {content.checks.map((label, index) => {
                    const state = checkState(index);
                    if (state === 'waiting') return null;
                    return (
                      <li key={label} className="flex items-start gap-2 text-sm">
                        {state === 'passed' && <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />}
                        {state === 'flagged' && <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" aria-hidden="true" />}
                        {state === 'running' && <span className="mt-1.5 h-3 w-3 shrink-0 animate-pulse rounded-full bg-sky-400" aria-hidden="true" />}
                        <span className={state === 'flagged' ? 'font-semibold text-amber-200' : 'text-slate-200'}>
                          {label}
                          {state === 'flagged' && <span className="block text-xs font-medium text-amber-300/90">{content.flagNote}</span>}
                          {state === 'passed' && index === content.flagIndex && (
                            <span className="block text-xs font-medium text-slate-400">{content.fixNote}</span>
                          )}
                        </span>
                      </li>
                    );
                  })}
                </ol>
              )}

              {/* Decision C — ELLIE's one question */}
              {phase === 'question-decision' && (
                <div className="mt-5 rounded-2xl border border-sky-400/50 bg-sky-400/10 p-4">
                  <p className="text-xs font-black uppercase tracking-widest text-sky-300">ELLIE asks</p>
                  <p className="mt-1.5 text-sm font-black text-white">{content.ellieQuestion}</p>
                  <div className="mt-3 space-y-2">
                    {content.ellieAnswers.map((answer) => (
                      <button
                        key={answer.label}
                        type="button"
                        onClick={() => answerEllie(answer)}
                        className="w-full rounded-xl border border-slate-500 bg-slate-900 px-4 py-2.5 text-left text-sm font-bold text-slate-100 hover:border-sky-300"
                      >
                        {answer.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {(phase === 'polish' || phase === 'deliver') && (
                <p className="mt-4 flex items-center gap-2 text-sm text-slate-300">
                  <span className="h-3 w-3 animate-pulse rounded-full bg-amber-400" aria-hidden="true" />
                  {phase === 'polish' ? 'LIZZY has the package…' : 'On its way to your workspace…'}
                </p>
              )}
            </>
          )}

          {phase === 'done' && (
            <>
              <p className="text-xs font-black uppercase tracking-widest text-emerald-300">Package delivered</p>
              <h3 className="mt-1.5 text-lg font-black text-white">“{jobText}”</h3>
              <p className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-emerald-400 px-3 py-1 text-xs font-black text-emerald-950">
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" /> VERIFIED LIVE — in your workspace
              </p>
              <div className="mt-4 rounded-2xl border border-slate-600 bg-slate-800 p-4">
                <p className="text-xs font-black uppercase tracking-widest text-slate-400">Built your way</p>
                <ul className="mt-2 space-y-1.5">
                  {builtYourWay.map((line) => (
                    <li key={line} className="flex items-start gap-2 text-sm text-slate-100">
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" aria-hidden="true" />
                      {line}
                    </li>
                  ))}
                </ul>
              </div>
              <p className="mt-4 text-sm leading-6 text-slate-200">
                That was a simulation of a real job. Run yours for real — 14-day free trial,
                25 credits, no card.
              </p>
              <p className="mt-1.5 text-sm font-semibold leading-6 text-amber-200">
                Your job comes with you — it will be waiting as your first job in the trial.
              </p>
              <div className="mt-4 space-y-2">
                <a
                  href={trialHref}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-amber-500 px-5 py-3.5 text-base font-black text-slate-950 hover:bg-amber-400"
                >
                  Try it out for free — start my 14-day trial
                  <ArrowRight className="h-5 w-5" aria-hidden="true" />
                </a>
                <a
                  href="/apps/invicta#get-the-app"
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl border-2 border-slate-500 px-5 py-3 text-sm font-black text-white hover:bg-slate-800"
                >
                  <Download className="h-4 w-4" aria-hidden="true" />
                  Download the app
                </a>
                <button
                  type="button"
                  onClick={reset}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl px-5 py-2 text-sm font-bold text-slate-300 hover:text-white"
                >
                  <RotateCcw className="h-4 w-4" aria-hidden="true" />
                  Run another simulation
                </button>
              </div>
            </>
          )}
        </section>
      </div>

      <p className="mt-4 text-xs leading-5 text-slate-400">
        Simulation — the steps and checks mirror a real Invicta run; your real job runs in the
        trial, in your own accounts.
      </p>
    </div>
  );
}
