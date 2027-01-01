'use client';

/**
 * "Try it out for free" — the hands-on Invicta replay
 * (owner acceptance test, Dec 27, 2026).
 *
 * What was wrong with the previous version: it described the
 * product in narration text beside an abstract 3D floor. The
 * visitor never saw a repo open, code change in an editor,
 * terminal output, or tests complete — nothing visibly finished.
 *
 * This version is a split-screen replay the visitor drives:
 *   LEFT  — a safe sample repo: file tree, files opening, and
 *           code changing in the editor as you watch (typed /
 *           diff lines, in the file they belong to).
 *   RIGHT — Invicta's visible activity, in the same replay and
 *           at the same time: the plan, named agents handing
 *           work to each other with their roles, terminal
 *           output, and tests running to a result.
 * Controls: choose a task, play, pause, scrub, restart/replay.
 * It visibly finishes: the end state is a reviewable result —
 * files changed (+/−), tests passed, and what the task now does.
 *
 * Honest by construction, in two clearly labeled halves:
 *   - The three sample tasks are a DEMO REPLAY of simulated
 *     sample data, labeled as such on the panel itself. No claim
 *     is made that a real sandbox ran for a sample.
 *   - A goal the visitor TYPES is submitted for real: it is
 *     POSTed to the engine's demo intake, admitted as a genuine
 *     job, and this panel follows that job's actual live feed
 *     and staged preview (see the live-job block below). The
 *     sample tasks travel into the studio only when the visitor
 *     taps the trial call to action, carried in the link as
 *     their first trial job (the trial_job wiring the studio
 *     page already reads — verified at both ends); a typed
 *     goal's finished job is claimed into the visitor's own
 *     account at conversion instead — the same work, continued.
 *
 * Two hosts render this component: the Elevate product page and
 * the joininvicta.com tenant homepage (mounted natively by the
 * tenant renderer). The studio lives ONLY on the Elevate host —
 * on joininvicta.com the tenant catch-all answers every
 * non-tenant path with the tenant homepage, so a relative
 * /apps/invicta href resolves there and the carried task is
 * lost (the demo→trial break verified Dec 29, 2026). Every
 * outbound Invicta-app link below is therefore ABSOLUTE to the
 * canonical host — the same convention the tenant site's own
 * buttons already use for signup / start-trial.
 *
 * The interactive 3D demo: the 3D studio floor (InvictaSimScene,
 * react-three-fiber) is mounted above the split screen and driven
 * by this same replay state — the job ticket flies to the station
 * whose agent is working, the camera follows it, and finished
 * work lands in the workspace zone. The scene is lazy-loaded
 * (ssr: false) so its WebGL bundle lands only when this demo
 * mounts. The split-screen replay remains the no-WebGL fallback
 * content and carries the same run where the floor cannot start.
 * prefers-reduced-motion (or the on-panel toggle) turns off the
 * typing effect: lines land whole, and the replay starts paused
 * so the visitor steps it themselves.
 *
 * The free-text goal box (owner correction, Dec 31, 2026 —
 * "fix it where if they type it it sends it… it actually does
 * the job"): a typed goal no longer runs a local replay. It is
 * transmitted to the real engine (POST /api/apps/invicta/demo/
 * jobs → lib/invicta/demo-jobs.ts, admitted under the platform
 * demo fixture through the canonical directInvictaJob path),
 * the panel polls the job's real live feed, and the staged
 * deliverable's actual preview is shown in the panel. An earlier
 * version of this box built a local job-brief replay and said
 * typing sent nothing anywhere; the owner rejected that
 * half-done state and it is gone. The goal text itself is
 * rendered everywhere as plain React text — never as markup.
 */

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import dynamic from 'next/dynamic';
import {
  AlertTriangle,
  ArrowRight,
  Boxes,
  CheckCircle2,
  ChevronRight,
  Download,
  FileCode2,
  FolderOpen,
  Handshake,
  ListChecks,
  Pause,
  Play,
  RotateCcw,
  ScrollText,
  TerminalSquare,
} from 'lucide-react';
import type { SimStation } from './InvictaSimScene';

/* The 3D studio floor (built Dec 26, 2026) — driven by this
   replay's state below: the active station, whether the run is
   animating, and whether the job has been delivered. Lazy-loaded
   so the three.js bundle only lands when a page mounts the demo. */
const InvictaSimScene = dynamic(() => import('./InvictaSimScene'), {
  ssr: false,
  loading: () => (
    <div className="flex h-full items-center justify-center bg-slate-950">
      <p role="status" className="text-sm font-bold text-amber-300">
        Loading the 3D studio floor…
      </p>
    </div>
  ),
});

/* ------------------------------------------------------------------ */
/* Replay data — simulated sample tasks. Every line below is sample   */
/* data for the demo, not a record of a real run.                     */
/* ------------------------------------------------------------------ */

type CodeLine = { text: string; kind: 'ctx' | 'add' | 'del' };
type TestLine = { label: string; result: 'pass' | 'fail' };

type ReplayEvent = {
  at: number;
  dur: number;
  stage: string;
  caption: string;
  agent: string;
  feedTitle: string;
  feedDetail: string;
  file?: string;
  addLines?: CodeLine[];
  terminal?: string[];
  tests?: TestLine[];
  plan?: string[];
};

type SampleTask = {
  id: string;
  label: string;
  short: string;
  repoName: string;
  files: { path: string; initial: CodeLine[] }[];
  events: ReplayEvent[];
  result: {
    summary: string;
    changed: { file: string; adds: number; dels: number }[];
    testsPassed: number;
    testsTotal: number;
  };
};

const ctx = (text: string): CodeLine => ({ text, kind: 'ctx' });
const add = (text: string): CodeLine => ({ text, kind: 'add' });
const del = (text: string): CodeLine => ({ text, kind: 'del' });

export const REPLAY_DURATION = 38;

const TASKS: SampleTask[] = [
  {
    id: 'bakery',
    label: 'Build my bakery a one-page website',
    short: 'Bakery website',
    repoName: 'customer-one-bakery',
    files: [
      {
        path: 'README.md',
        initial: [ctx('# Customer One Bakery'), ctx('One-page site: hero, today’s menu, visit info.'), ctx('Photos: case-morning.jpg, oven.jpg')],
      },
      {
        path: 'src/data/menu.ts',
        initial: [ctx('export const menu = ['), ctx('  { name: "Sourdough loaf", price: 9 },'), ctx('  { name: "Croissant", price: 3.25 }, // old draft'), ctx('];')],
      },
      {
        path: 'src/app/page.tsx',
        initial: [ctx('export default function Page() {'), ctx('  return <main>{/* TODO: build the page */}</main>;'), ctx('}')],
      },
      { path: 'src/components/Hero.tsx', initial: [ctx('// Hero — not started yet')] },
      {
        path: 'tests/menu.test.ts',
        initial: [ctx('test("menu prices match the current price list", …)'), ctx('test("page builds and tap-to-call renders", …)')],
      },
    ],
    events: [
      {
        at: 0, dur: 3, stage: 'Inspect', caption: 'ELLIE logs the job and opens the sample repo.',
        agent: 'ELLIE · Support', file: 'README.md',
        feedTitle: 'Job received', feedDetail: 'ELLIE logged “Build my bakery a one-page website” and opened the repo for PARIS.',
        terminal: ['$ invicta run — repo: customer-one-bakery', '✓ workspace opened (sample repo)'],
      },
      {
        at: 3, dur: 4, stage: 'Inspect', caption: 'PARIS inspects the repo — files opening on the left.',
        agent: 'PARIS · Engineering lead', file: 'src/data/menu.ts',
        feedTitle: 'Inspecting the repo', feedDetail: 'PARIS read README.md and src/data/menu.ts. One flag noted: the croissant price is marked “old draft”.',
        terminal: ['$ ls src src/data tests', 'README.md  src/app/page.tsx  src/data/menu.ts  tests/menu.test.ts'],
      },
      {
        at: 7, dur: 4, stage: 'Plan', caption: 'PARIS publishes the plan, then hands the build order to the crew.',
        agent: 'PARIS · Engineering lead',
        feedTitle: 'Plan published', feedDetail: 'PARIS → ELLIE, LIZZY, ZORA: build order shared. ZORA will verify — nothing ships on PARIS’s say-so.',
        plan: ['One page: hero, today’s menu, visit info', 'Menu prices from the current price list only', 'Tap-to-call and directions up top', 'ZORA verifies build + prices before delivery'],
      },
      {
        at: 11, dur: 5, stage: 'Build', caption: 'PARIS writes the page — watch the editor on the left.',
        agent: 'PARIS · Engineering lead', file: 'src/app/page.tsx',
        feedTitle: 'Building the page', feedDetail: 'PARIS is writing src/app/page.tsx in the editor — hero, menu, hours, call button.',
        addLines: [
          del('  return <main>{/* TODO: build the page */}</main>;'),
          add('  return ('),
          add('    <main>'),
          add('      <Hero photo="case-morning.jpg" headline="Baked at dawn." />'),
          add('      <Menu items={menu} />'),
          add('      <Hours open="Tue–Sun · 7:00–15:00" />'),
          add('      <CallButton number={bakery.phone} sticky />'),
          add('    </main>'),
          add('  );'),
        ],
        terminal: ['$ edit src/app/page.tsx', '+9 −1 lines'],
      },
      {
        at: 16, dur: 4, stage: 'Build', caption: 'PARIS builds the hero; LIZZY takes the words and the visit info.',
        agent: 'PARIS · Engineering lead', file: 'src/components/Hero.tsx',
        feedTitle: 'Hero component + handoff', feedDetail: 'PARIS → LIZZY: hero structure is in — LIZZY owns the headline words and the handoff notes.',
        addLines: [
          del('// Hero — not started yet'),
          add('export function Hero({ photo, headline }) {'),
          add('  return <header><img src={photo} alt="The morning case" />'),
          add('    <h1>{headline}</h1></header>;'),
          add('}'),
        ],
        terminal: ['$ edit src/components/Hero.tsx', '+4 −1 lines'],
      },
      {
        at: 20, dur: 4, stage: 'Test', caption: 'ZORA runs the checks — one fails. Watch the test board.',
        agent: 'ZORA · QA & compliance', file: 'tests/menu.test.ts',
        feedTitle: 'ZORA is checking', feedDetail: 'Build is clean, but the price check fails: the croissant price came from the old draft menu PARIS flagged at inspection.',
        terminal: ['$ npm test', 'FAIL tests/menu.test.ts', '  ✗ menu prices match the current price list', '  ✓ page builds and tap-to-call renders', 'Tests: 1 failed, 1 passed'],
        tests: [
          { label: 'Page builds clean', result: 'pass' },
          { label: 'Menu prices match the current price list', result: 'fail' },
          { label: 'Tap-to-call renders the bakery number', result: 'pass' },
          { label: 'Phone layout holds at 390px', result: 'pass' },
        ],
      },
      {
        at: 24, dur: 5, stage: 'Fix', caption: 'PARIS fixes the price at its source — the menu data, not the symptom.',
        agent: 'PARIS · Engineering lead', file: 'src/data/menu.ts',
        feedTitle: 'Root-cause fix', feedDetail: 'ZORA → PARIS: failing check handed back with the trace. PARIS corrected the stale price in src/data/menu.ts — the one source the page reads.',
        addLines: [del('  { name: "Croissant", price: 3.25 }, // old draft'), add('  { name: "Croissant", price: 4.50 }, // current price list')],
        terminal: ['$ edit src/data/menu.ts', '+1 −1 lines — stale draft price replaced at the source'],
      },
      {
        at: 29, dur: 4, stage: 'Test', caption: 'ZORA re-runs the whole suite — every check green.',
        agent: 'ZORA · QA & compliance', file: 'tests/menu.test.ts',
        feedTitle: 'Re-verified', feedDetail: 'ZORA re-ran the full suite after the fix — not just the failing check. All 4 pass.',
        terminal: ['$ npm test', 'PASS tests/menu.test.ts', 'Tests: 4 passed, 4 total'],
        tests: [
          { label: 'Page builds clean', result: 'pass' },
          { label: 'Menu prices match the current price list', result: 'pass' },
          { label: 'Tap-to-call renders the bakery number', result: 'pass' },
          { label: 'Phone layout holds at 390px', result: 'pass' },
        ],
      },
      {
        at: 33, dur: 5, stage: 'Deliver', caption: 'LIZZY packages the result — the finished state is on the right.',
        agent: 'LIZZY · Admin & media',
        feedTitle: 'Delivered', feedDetail: 'LIZZY packaged the finished page with the change list and test record below. Review it, then carry this same job into the trial.',
      },
    ],
    result: {
      summary: 'A one-page bakery site: hero with the morning-case photo, today’s menu at current prices, hours, and a sticky tap-to-call button — built, checked, and fixed at the source when one price was stale.',
      changed: [
        { file: 'src/app/page.tsx', adds: 9, dels: 1 },
        { file: 'src/components/Hero.tsx', adds: 4, dels: 1 },
        { file: 'src/data/menu.ts', adds: 1, dels: 1 },
      ],
      testsPassed: 4,
      testsTotal: 4,
    },
  },
  {
    id: 'checkout',
    label: 'Fix a checkout that double-charges customers',
    short: 'Checkout double-charge fix',
    repoName: 'shop-checkout',
    files: [
      {
        path: 'src/payments/charge.ts',
        initial: [
          ctx('export async function charge(order) {'),
          ctx('  // retry path re-enters charge() — see trace'),
          ctx('  return gateway.charge(order.total, order.card);'),
          ctx('}'),
        ],
      },
      {
        path: 'tests/payments.test.ts',
        initial: [ctx('test("one order is charged exactly once, even on retry", …)'), ctx('test("receipt is returned for a completed order", …)')],
      },
      { path: 'src/app/checkout/page.tsx', initial: [ctx('// Checkout page — calls charge(order) on confirm')] },
    ],
    events: [
      {
        at: 0, dur: 3, stage: 'Inspect', caption: 'ELLIE logs the job; PARIS opens the payments code.',
        agent: 'ELLIE · Support', file: 'src/payments/charge.ts',
        feedTitle: 'Job received', feedDetail: 'ELLIE logged the double-charge report and handed it to PARIS with the affected flow: cart → confirm → charge.',
        terminal: ['$ invicta run — repo: shop-checkout', '✓ workspace opened (sample repo)'],
      },
      {
        at: 3, dur: 5, stage: 'Reproduce', caption: 'PARIS reproduces the double charge first — no guessing.',
        agent: 'PARIS · Engineering lead', file: 'tests/payments.test.ts',
        feedTitle: 'Bug reproduced', feedDetail: 'The repro test submits the same payment twice — the customer is charged twice. The bug is real and pinned before anything is changed.',
        terminal: ['$ npm test -- payments', 'FAIL  one order is charged exactly once, even on retry', '  expected 1 charge, received 2', 'Tests: 1 failed, 1 passed'],
        tests: [
          { label: 'Double charge reproduced before the fix', result: 'fail' },
          { label: 'Receipt returned for a completed order', result: 'pass' },
        ],
      },
      {
        at: 8, dur: 4, stage: 'Plan', caption: 'PARIS traces the flow and publishes the fix plan.',
        agent: 'PARIS · Engineering lead',
        feedTitle: 'Plan published', feedDetail: 'Trace: a network retry re-enters charge() with no memory of the first charge. PARIS → ZORA: fix is one idempotent charge keyed by order ID, plus a duplicate guard.',
        plan: ['Make charge() idempotent — one charge per order ID', 'Return the existing receipt if the order already charged', 'Add a duplicate-charge guard so it cannot recur', 'ZORA re-runs the whole checkout suite'],
        terminal: ['$ trace cart → confirm → charge', 'retry re-enters charge() — no idempotency key'],
      },
      {
        at: 12, dur: 6, stage: 'Fix', caption: 'PARIS fixes charge() at the source — watch the editor.',
        agent: 'PARIS · Engineering lead', file: 'src/payments/charge.ts',
        feedTitle: 'Fixing at the source', feedDetail: 'PARIS is rewriting src/payments/charge.ts: the charge is keyed by order ID, and a retry now returns the first receipt instead of charging again.',
        addLines: [
          del('  return gateway.charge(order.total, order.card);'),
          add('  if (await alreadyCharged(order.id)) return receiptFor(order.id);'),
          add('  return gateway.charge(order.total, order.card, {'),
          add('    idempotencyKey: order.id,'),
          add('  });'),
        ],
        terminal: ['$ edit src/payments/charge.ts', '+4 −1 lines'],
      },
      {
        at: 18, dur: 5, stage: 'Test', caption: 'ZORA re-runs the whole payments suite.',
        agent: 'ZORA · QA & compliance', file: 'tests/payments.test.ts',
        feedTitle: 'ZORA is checking', feedDetail: 'ZORA re-ran the full suite — the repro that failed now passes, and the retry path returns the original receipt.',
        terminal: ['$ npm test -- payments', 'PASS tests/payments.test.ts', 'Tests: 14 passed, 14 total'],
        tests: [
          { label: 'Double charge reproduced before the fix', result: 'pass' },
          { label: 'One order charged exactly once, even on retry', result: 'pass' },
          { label: 'Receipt returned for a completed order', result: 'pass' },
          { label: 'Duplicate-charge guard blocks a second charge', result: 'pass' },
        ],
      },
      {
        at: 23, dur: 5, stage: 'Review', caption: 'ELLIE drafts the customer note; LIZZY packages the result.',
        agent: 'ELLIE · Support',
        feedTitle: 'Handoff packaged', feedDetail: 'ELLIE → LIZZY: affected-order list drafted for refunds. LIZZY packaged the fix, the trace, and the test record below.',
        terminal: ['$ invicta ledger — run recorded', '✓ every step above is in the run ledger'],
      },
      {
        at: 28, dur: 10, stage: 'Deliver', caption: 'Delivered — review the change list and the test record on the right.',
        agent: 'LIZZY · Admin & media',
        feedTitle: 'Delivered', feedDetail: 'The checkout now charges each order exactly once. Review the result, then carry this same job into the trial.',
      },
    ],
    result: {
      summary: 'The double charge is fixed at its source: charge() is idempotent per order, retries return the original receipt, and a duplicate-charge guard keeps it from coming back. The repro that failed before the fix passes after it.',
      changed: [{ file: 'src/payments/charge.ts', adds: 4, dels: 1 }],
      testsPassed: 14,
      testsTotal: 14,
    },
  },
  {
    id: 'salon',
    label: 'Add a booking page to my salon site',
    short: 'Salon booking page',
    repoName: 'salon-site',
    files: [
      {
        path: 'src/data/services.ts',
        initial: [ctx('export const services = ['), ctx('  { name: "Cut", minutes: 45, price: 55 },'), ctx('  { name: "Color", minutes: 120, price: 140 },'), ctx('];')],
      },
      {
        path: 'src/lib/slots.ts',
        initial: [ctx('// One shared calendar for every chair — see ZORA’s check'), ctx('export const calendar = createCalendar("shared");')],
      },
      { path: 'src/app/book/page.tsx', initial: [ctx('export default function BookPage() {'), ctx('  return <main>{/* TODO: booking */}</main>;'), ctx('}')] },
      { path: 'tests/booking.test.ts', initial: [ctx('test("two clients cannot take the same slot", …)'), ctx('test("confirmation text is sent on booking", …)')] },
    ],
    events: [
      {
        at: 0, dur: 3, stage: 'Inspect', caption: 'ELLIE logs the job; PARIS opens the salon repo.',
        agent: 'ELLIE · Support', file: 'src/data/services.ts',
        feedTitle: 'Job received', feedDetail: 'ELLIE logged “Add a booking page” and opened the repo. Services and durations are already on file.',
        terminal: ['$ invicta run — repo: salon-site', '✓ workspace opened (sample repo)'],
      },
      {
        at: 3, dur: 4, stage: 'Plan', caption: 'PARIS publishes the plan and hands the pieces out.',
        agent: 'PARIS · Engineering lead',
        feedTitle: 'Plan published', feedDetail: 'PARIS → LIZZY, ZORA: booking page with real durations, per-chair calendars, confirmation text, and a reminder. ZORA verifies no slot can double-book.',
        plan: ['Booking page linked from the salon site', 'Services with real durations and prices', 'One calendar per chair — no shared slots', 'Confirmation text + a reminder before the visit'],
      },
      {
        at: 7, dur: 6, stage: 'Build', caption: 'PARIS builds the booking page — watch the editor.',
        agent: 'PARIS · Engineering lead', file: 'src/app/book/page.tsx',
        feedTitle: 'Building the booking page', feedDetail: 'PARIS is writing src/app/book/page.tsx: service picker, slot picker, confirmation, reminder.',
        addLines: [
          del('  return <main>{/* TODO: booking */}</main>;'),
          add('  return ('),
          add('    <main>'),
          add('      <ServicePicker services={services} />'),
          add('      <SlotPicker calendar={calendarFor(chair)} />'),
          add('      <Confirm onBook={(b) => sendText(b.client, "Booked — see you soon")} />'),
          add('      <Reminder at={visit.minus("2 hours")} />'),
          add('    </main>'),
          add('  );'),
        ],
        terminal: ['$ edit src/app/book/page.tsx', '+8 −1 lines'],
      },
      {
        at: 13, dur: 5, stage: 'Test', caption: 'ZORA checks the slots — two chairs are sharing one calendar.',
        agent: 'ZORA · QA & compliance', file: 'tests/booking.test.ts',
        feedTitle: 'ZORA found a real flaw', feedDetail: 'The page builds, but ZORA’s check fails: src/lib/slots.ts gives every chair the same calendar, so two clients can take the same time.',
        terminal: ['$ npm test -- booking', 'FAIL  two clients cannot take the same slot', '  chair A and chair B both hold Tue 10:30', 'Tests: 1 failed, 1 passed'],
        tests: [
          { label: 'Booking page builds clean', result: 'pass' },
          { label: 'Two clients cannot take the same slot', result: 'fail' },
          { label: 'Confirmation text sends on booking', result: 'pass' },
        ],
      },
      {
        at: 18, dur: 5, stage: 'Fix', caption: 'PARIS splits the calendars at the source.',
        agent: 'PARIS · Engineering lead', file: 'src/lib/slots.ts',
        feedTitle: 'Root-cause fix', feedDetail: 'ZORA → PARIS: failing check handed back. PARIS replaced the one shared calendar with one calendar per chair, in the file every booking reads.',
        addLines: [del('export const calendar = createCalendar("shared");'), add('export const calendarFor = (chair) => createCalendar(`chair-${chair.id}`);')],
        terminal: ['$ edit src/lib/slots.ts', '+1 −1 lines — one calendar per chair'],
      },
      {
        at: 23, dur: 5, stage: 'Test', caption: 'ZORA re-runs every booking check — all green.',
        agent: 'ZORA · QA & compliance', file: 'tests/booking.test.ts',
        feedTitle: 'Re-verified', feedDetail: 'Full suite re-run after the fix: no slot can double-book, confirmations send, layout holds.',
        terminal: ['$ npm test -- booking', 'PASS tests/booking.test.ts', 'Tests: 4 passed, 4 total'],
        tests: [
          { label: 'Booking page builds clean', result: 'pass' },
          { label: 'Two clients cannot take the same slot', result: 'pass' },
          { label: 'Confirmation text sends on booking', result: 'pass' },
          { label: 'Phone layout holds at 390px', result: 'pass' },
        ],
      },
      {
        at: 28, dur: 10, stage: 'Deliver', caption: 'LIZZY packages the result — review it on the right.',
        agent: 'LIZZY · Admin & media',
        feedTitle: 'Delivered', feedDetail: 'Booking is live in the sample: pick a service, take a real slot, get a confirmation and a reminder. Review the result, then carry this job into the trial.',
      },
    ],
    result: {
      summary: 'A booking page with real services and durations, one calendar per chair so no slot can double-book, a confirmation text on booking, and a reminder before the visit — including the shared-calendar flaw ZORA caught and PARIS fixed at the source.',
      changed: [
        { file: 'src/app/book/page.tsx', adds: 8, dels: 1 },
        { file: 'src/lib/slots.ts', adds: 1, dels: 1 },
      ],
      testsPassed: 4,
      testsTotal: 4,
    },
  },
];

const STAGES = ['Inspect', 'Plan', 'Build', 'Test', 'Deliver'];

/* ------------------------------------------------------------------ */
/* The visitor's own goal — a REAL job (owner correction,            */
/* Dec 31, 2026: "fix it where if they type it it sends it — it      */
/* actually does the job").                                          */
/*                                                                    */
/* A typed goal is POSTed to /api/apps/invicta/demo/jobs, which      */
/* admits it through the engine's canonical intake under the        */
/* platform demo fixture (lib/invicta/demo-jobs.ts): a real run,    */
/* planned, built, and verified by readback in the Invicta-         */
/* provided workspace — the platform lane. This panel then polls    */
/* the job's real live feed (the same builder the Studio polls)     */
/* and the 3D floor follows the job's real steps. When the job      */
/* stages, the panel shows the actual built page through the        */
/* demo preview route. The claim token returned at submission is    */
/* kept in this browser; at conversion it rides into the Studio     */
/* (demo_claim) and the finished job is re-homed into the           */
/* visitor's own account — the same work, continued. The three       */
/* sample tasks above remain what they always were: recorded        */
/* replays, labeled as samples.                                     */
/* ------------------------------------------------------------------ */

export const DEMO_GOAL_MAX_LENGTH = 1000;

const DEMO_STORAGE_KEY = 'invicta-demo-job-v1';

type LiveStep = { ordinal: number; name: string; status: string };
type LiveEvent = { id: number; level: string; message: string };

type LiveJobState = {
  goal: string;
  runId: string;
  claimToken: string;
  phase: 'submitting' | 'running' | 'staged' | 'failed';
  runStatus: string;
  steps: LiveStep[];
  events: LiveEvent[];
  files: string[] | null;
  platformState: string | null;
  note: string | null;
};

function readStoredDemoJob(): { runId: string; claimToken: string; goal: string } | null {
  try {
    const raw = window.localStorage.getItem(DEMO_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { runId?: unknown; claimToken?: unknown; goal?: unknown };
    if (
      typeof parsed.runId === 'string' &&
      typeof parsed.claimToken === 'string' &&
      parsed.runId &&
      parsed.claimToken
    ) {
      return {
        runId: parsed.runId,
        claimToken: parsed.claimToken,
        goal: typeof parsed.goal === 'string' ? parsed.goal : '',
      };
    }
  } catch {
    // Storage is a convenience for resuming the visitor's job,
    // never the record itself.
  }
  return null;
}

function liveStation(job: LiveJobState | null): SimStation {
  if (!job) return 'desk';
  if (job.phase === 'staged') return 'workspace';
  if (job.phase !== 'running') return 'desk';
  const active =
    job.steps.find((s) => s.status === 'running' || s.status === 'in_progress' || s.status === 'active') ??
    job.steps.find((s) => s.status !== 'completed' && s.status !== 'failed' && s.status !== 'skipped');
  if (!active) return job.steps.length > 0 ? 'paris' : 'desk';
  return active.ordinal >= 3 ? 'zora' : 'paris';
}

/* ------------------------------------------------------------------ */

export function InvictaSimDemo() {
  const [task, setTask] = useState<SampleTask>(TASKS[0]);
  const [elapsed, setElapsed] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [started, setStarted] = useState(false);
  const [reduceMotion, setReduceMotion] = useState(false);
  const elapsedRef = useRef(0);
  elapsedRef.current = elapsed;

  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setReduceMotion(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setReduceMotion(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    if (!playing) return;
    const timer = setInterval(() => {
      const next = elapsedRef.current + 0.1;
      if (next >= REPLAY_DURATION) {
        setElapsed(REPLAY_DURATION);
        setPlaying(false);
      } else {
        setElapsed(next);
      }
    }, 100);
    return () => clearInterval(timer);
  }, [playing]);

  const pickTask = useCallback((next: SampleTask) => {
    setTask(next);
    setElapsed(0);
    setPlaying(false);
    setStarted(false);
  }, []);

  // The visitor's own goal: typed text is SUBMITTED to the real
  // engine (POST /api/apps/invicta/demo/jobs). The panel then
  // follows that job — not a replay. The claim token the intake
  // returns is kept in this browser (localStorage) so the job
  // survives a page reload and can be claimed into the visitor's
  // own account at conversion.
  const [goalDraft, setGoalDraft] = useState('');
  const [liveJob, setLiveJob] = useState<LiveJobState | null>(null);
  const [showLive, setShowLive] = useState(false);
  const [submitNote, setSubmitNote] = useState<string | null>(null);
  const liveCursorRef = useRef(0);

  const submitGoal = useCallback(
    async (e: FormEvent<HTMLFormElement>) => {
      e.preventDefault();
      const goal = goalDraft.replace(/\s+/g, ' ').trim().slice(0, DEMO_GOAL_MAX_LENGTH);
      if (!goal) return;
      setSubmitNote(null);
      // A returning visitor's stored token makes the server hand
      // back THEIR job (one demo job per visitor) instead of
      // admitting a second one.
      const stored = readStoredDemoJob();
      setLiveJob({
        goal,
        runId: stored?.runId ?? '',
        claimToken: stored?.claimToken ?? '',
        phase: 'submitting',
        runStatus: '',
        steps: [],
        events: [],
        files: null,
        platformState: null,
        note: null,
      });
      setShowLive(true);
      try {
        const res = await fetch('/api/apps/invicta/demo/jobs', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ goal, claimToken: stored?.claimToken ?? null }),
        });
        const payload = (await res.json().catch(() => null)) as
          | { runId?: string; claimToken?: string; goal?: string; error?: string }
          | null;
        if (!res.ok || !payload?.runId || !payload?.claimToken) {
          setLiveJob(null);
          setShowLive(false);
          setSubmitNote(
            payload?.error ??
              'The demo could not take your goal just now. Your words are still in the box — try again, or start the free trial and it runs as your first job there.',
          );
          return;
        }
        try {
          window.localStorage.setItem(
            DEMO_STORAGE_KEY,
            JSON.stringify({
              runId: payload.runId,
              claimToken: payload.claimToken,
              goal: payload.goal ?? goal,
            }),
          );
        } catch {
          // Storage only resumes the panel; the job itself is real either way.
        }
        liveCursorRef.current = 0;
        setLiveJob({
          goal: payload.goal ?? goal,
          runId: payload.runId,
          claimToken: payload.claimToken,
          phase: 'running',
          runStatus: 'queued',
          steps: [],
          events: [],
          files: null,
          platformState: null,
          note:
            payload.goal && payload.goal !== goal
              ? 'You already have a demo job — here it is. One free demo job per visitor; the trial below takes your next goal.'
              : null,
        });
      } catch {
        setLiveJob(null);
        setShowLive(false);
        setSubmitNote(
          'The demo could not be reached just now. Your goal is still in the box — try again, or start the free trial and it runs as your first job there.',
        );
      }
    },
    [goalDraft],
  );

  // On mount, a stored demo job comes back to the front of the
  // panel — the visitor's work is never buried behind the samples.
  useEffect(() => {
    const stored = readStoredDemoJob();
    if (!stored) return;
    setLiveJob((current) =>
      current && current.runId
        ? current
        : {
            goal: stored.goal,
            runId: stored.runId,
            claimToken: stored.claimToken,
            phase: 'running',
            runStatus: '',
            steps: [],
            events: [],
            files: null,
            platformState: null,
            note: null,
          },
    );
    setShowLive(true);
  }, []);

  const liveRunId = liveJob?.runId ?? '';
  const liveClaimToken = liveJob?.claimToken ?? '';
  const liveActive = Boolean(liveJob && liveJob.phase === 'running' && liveJob.runId);

  // Poll the job's REAL live feed while it runs — the same feed
  // builder the customer's Studio polls, cursor-based.
  useEffect(() => {
    if (!liveActive) return;
    let cancelled = false;
    let timer: number | undefined;
    const poll = async () => {
      try {
        const res = await fetch(
          `/api/apps/invicta/demo/jobs/${liveRunId}?after=${liveCursorRef.current}`,
          { headers: { 'x-invicta-demo-claim': liveClaimToken }, cache: 'no-store' },
        );
        if (cancelled) return;
        if (res.status === 404) {
          setLiveJob((j) =>
            j
              ? {
                  ...j,
                  phase: 'failed',
                  note: 'This demo job has moved into an Invicta account, or could not be found. Open the Studio to keep working on it — your goal also rides into the trial below.',
                }
              : j,
          );
          return;
        }
        if (!res.ok) throw new Error('demo feed unavailable');
        const feed = (await res.json()) as {
          run: { status: string; goal: string };
          terminal: boolean;
          cursor: number;
          steps: Array<{ ordinal: number; name: string; status: string }>;
          events: Array<{ id: number; level: string; message: string }>;
          demo: { state: string | null; files: string[] | null };
        };
        if (cancelled) return;
        liveCursorRef.current = feed.cursor;
        setLiveJob((j) => {
          if (!j) return j;
          const staged =
            feed.demo.state === 'staged' ||
            (feed.terminal && feed.run.status === 'completed');
          const failed = feed.terminal && !staged;
          return {
            ...j,
            goal: feed.run.goal || j.goal,
            runStatus: feed.run.status,
            steps: feed.steps.map((s) => ({
              ordinal: s.ordinal,
              name: s.name,
              status: s.status,
            })),
            events: [...j.events, ...feed.events].slice(-40),
            files: feed.demo.files ?? j.files,
            platformState: feed.demo.state ?? j.platformState,
            phase: staged ? 'staged' : failed ? 'failed' : 'running',
            note: failed
              ? 'This job did not finish. Its record stays right here — and your goal carries into the trial below as your first job, so nothing is lost.'
              : j.note,
          };
        });
        if (!feed.terminal && !cancelled) {
          timer = window.setTimeout(() => void poll(), 2500);
        }
      } catch {
        if (!cancelled) timer = window.setTimeout(() => void poll(), 4000);
      }
    };
    void poll();
    return () => {
      cancelled = true;
      if (timer) window.clearTimeout(timer);
    };
  }, [liveActive, liveRunId, liveClaimToken]);

  const play = useCallback(() => {
    if (elapsedRef.current >= REPLAY_DURATION) setElapsed(0);
    setStarted(true);
    setPlaying(true);
  }, []);

  const restart = useCallback(() => {
    setElapsed(0);
    setStarted(true);
    setPlaying(true);
  }, []);

  const seek = useCallback((value: number) => {
    setStarted(true);
    setElapsed(Math.max(0, Math.min(REPLAY_DURATION, value)));
  }, []);

  const finished = elapsed >= REPLAY_DURATION;

  const derived = useMemo(() => {
    const visible = task.events.filter((e) => elapsed >= e.at);
    const current = [...visible].pop() ?? null;
    const openFile = [...visible].reverse().find((e) => e.file)?.file ?? task.files[0].path;

    const fileLines = (path: string): CodeLine[] => {
      const base = task.files.find((f) => f.path === path);
      if (!base) return [];
      let lines = [...base.initial];
      for (const e of visible) {
        if (e.file !== path || !e.addLines) continue;
        const progress = reduceMotion ? 1 : Math.max(0, Math.min(1, (elapsed - e.at) / e.dur));
        const count = Math.ceil(progress * e.addLines.length);
        const chunk = e.addLines.slice(0, count);
        for (const line of chunk) {
          if (line.kind === 'del') {
            const idx = lines.findIndex((l) => l.kind === 'ctx' && l.text === line.text);
            if (idx >= 0) lines = [...lines.slice(0, idx), line, ...lines.slice(idx + 1)];
            else lines = [...lines, line];
          } else if (line.kind === 'add') {
            lines = [...lines, line];
          }
        }
      }
      return lines;
    };

    const terminal: string[] = [];
    for (const e of visible) {
      if (!e.terminal) continue;
      const progress = reduceMotion ? 1 : Math.max(0, Math.min(1, (elapsed - e.at) / e.dur));
      terminal.push(...e.terminal.slice(0, Math.ceil(progress * e.terminal.length)));
    }

    let tests: TestLine[] = [];
    let plan: string[] = [];
    for (const e of visible) {
      if (e.tests) tests = e.tests;
      if (e.plan) plan = e.plan;
    }
    const openedFiles = new Set(visible.map((e) => e.file).filter(Boolean) as string[]);
    return { visible, current, openFile, fileLines, terminal, tests, plan, openedFiles };
  }, [task, elapsed, reduceMotion]);

  const trialJobText = `${task.label} (From my demo replay — ${task.result.summary})`;
  const trialHref = `https://www.elevateforhumanity.org/apps/invicta/studio?trial_job=${encodeURIComponent(trialJobText)}&source=sim`;

  // Live mode: the visitor's own real job is on the panel. Its
  // trial link carries BOTH the goal (trial_job — the words are
  // never lost) and the claim token (demo_claim — the finished
  // job itself moves into their account, not a restart).
  const liveMode = showLive && liveJob !== null;
  const liveTrialHref = liveJob
    ? `https://www.elevateforhumanity.org/apps/invicta/studio?trial_job=${encodeURIComponent(liveJob.goal)}&demo_claim=${encodeURIComponent(liveJob.claimToken)}&source=demo`
    : trialHref;
  const liveShort =
    liveJob && liveJob.goal.length > 56 ? `${liveJob.goal.slice(0, 56).trimEnd()}…` : (liveJob?.goal ?? '');
  const currentStage = derived.current?.stage ?? 'Ready';
  const stageIndex = STAGES.findIndex(
    (s) =>
      currentStage === s ||
      (s === 'Build' && (currentStage === 'Fix' || currentStage === 'Reproduce')) ||
      (s === 'Test' && currentStage === 'Review'),
  );

  // The 3D floor follows the replay: before the run the ticket
  // sits at the front desk, during it the ticket flies to the
  // working agent's station, and a delivered job lands in the
  // workspace zone.
  const sceneStation: SimStation =
    !started || !derived.current
      ? 'desk'
      : finished || currentStage === 'Deliver'
        ? 'workspace'
        : derived.current.agent.startsWith('PARIS')
          ? 'paris'
          : derived.current.agent.startsWith('ZORA')
            ? 'zora'
            : derived.current.agent.startsWith('LIZZY')
              ? 'lizzy'
              : 'ellie';

  // In live mode the floor follows the REAL job: its active plan
  // step picks the station, a running job animates, and a staged
  // job lands in the workspace.
  const floorStation: SimStation = liveMode ? liveStation(liveJob) : sceneStation;
  const floorAnimating = liveMode ? liveJob.phase === 'running' || liveJob.phase === 'submitting' : playing;
  const floorDelivered = liveMode ? liveJob.phase === 'staged' : finished;

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        <span className="rounded-full bg-amber-500 px-3 py-1 text-xs font-black text-slate-950">
          {liveMode ? 'YOUR JOB — LIVE' : 'LIVE DEMO'}
        </span>
        <p className="text-sm text-slate-300">
          {liveMode
            ? 'This is your goal, running as a real Invicta job. The three samples are recorded replays.'
            : 'The sample tasks are recorded replays with sample data. Type your own goal below and the crew runs it as a real job — live.'}
        </p>
      </div>

      <div className="mt-5" role="group" aria-label="Choose a sample task or type your own goal">
        <p className="text-xs font-black uppercase tracking-widest text-slate-400">1 · Watch a harmless sample task — or hand the crew your own goal and watch it run for real</p>
        <div className="mt-2 flex flex-wrap gap-2">
          {TASKS.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                pickTask(t);
                setShowLive(false);
              }}
              aria-pressed={!liveMode && task.id === t.id}
              className={`rounded-xl border px-4 py-2.5 text-sm font-bold transition ${
                !liveMode && task.id === t.id
                  ? 'border-amber-400 bg-amber-500/15 text-amber-200'
                  : 'border-slate-600 bg-slate-800 text-slate-200 hover:border-slate-400'
              }`}
            >
              {t.label}
            </button>
          ))}
          {liveJob && (
            <button
              key="live-job"
              type="button"
              onClick={() => setShowLive(true)}
              aria-pressed={liveMode}
              className={`max-w-full truncate rounded-xl border px-4 py-2.5 text-sm font-bold transition ${
                liveMode
                  ? 'border-amber-400 bg-amber-500/15 text-amber-200'
                  : 'border-slate-600 bg-slate-800 text-slate-200 hover:border-slate-400'
              }`}
            >
              Your goal: {liveShort}
            </button>
          )}
        </div>
        <form onSubmit={submitGoal} className="mt-3 flex flex-wrap items-center gap-2">
          <label htmlFor="invicta-own-goal" className="sr-only">
            Type your own goal
          </label>
          <input
            id="invicta-own-goal"
            type="text"
            value={goalDraft}
            onChange={(e) => setGoalDraft(e.target.value)}
            maxLength={DEMO_GOAL_MAX_LENGTH}
            placeholder="Type your own goal — e.g. “A page where my clients can book and pay”"
            className="min-w-[240px] flex-1 rounded-xl border border-slate-600 bg-slate-900 px-4 py-2.5 text-sm font-semibold text-slate-100 placeholder:font-normal placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
          />
          <button
            type="submit"
            disabled={!goalDraft.trim() || liveJob?.phase === 'submitting'}
            className="rounded-xl bg-amber-500 px-4 py-2.5 text-sm font-black text-slate-950 transition hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {liveJob?.phase === 'submitting' ? 'Sending…' : 'Run it for real'}
          </button>
        </form>
        <p className="mt-2 text-xs leading-5 text-slate-400">
          Type your goal and hand it to the crew: it goes to Invicta as a real job — planned, built, and checked in
          Invicta’s workspace — and the finished page is staged right here for your preview. One free demo job per
          visitor. Nothing is published or exported from the demo — publishing and export live in the trial and the plans.
        </p>
        {submitNote && (
          <p role="alert" className="mt-2 rounded-xl border border-amber-500/50 bg-amber-500/10 px-3 py-2 text-xs font-semibold leading-5 text-amber-200">
            {submitNote}
          </p>
        )}
      </div>

      {!liveMode && (
        <>
      <div className="mt-5 flex flex-wrap items-center gap-3">
        <p className="w-full text-xs font-black uppercase tracking-widest text-slate-400">2 · Drive the replay</p>
        {!playing ? (
          <button type="button" onClick={play} className="inline-flex items-center gap-2 rounded-xl bg-amber-500 px-5 py-3 text-sm font-black text-slate-950 hover:bg-amber-400">
            <Play className="h-4 w-4" aria-hidden="true" /> {finished ? 'Replay' : started ? 'Resume' : 'Play the replay'}
          </button>
        ) : (
          <button type="button" onClick={() => setPlaying(false)} className="inline-flex items-center gap-2 rounded-xl bg-amber-500 px-5 py-3 text-sm font-black text-slate-950 hover:bg-amber-400">
            <Pause className="h-4 w-4" aria-hidden="true" /> Pause
          </button>
        )}
        <button type="button" onClick={restart} className="inline-flex items-center gap-2 rounded-xl border border-slate-500 px-4 py-3 text-sm font-bold text-slate-100 hover:bg-slate-800">
          <RotateCcw className="h-4 w-4" aria-hidden="true" /> Restart
        </button>
        <label className="flex min-w-[180px] flex-1 items-center gap-3">
          <span className="sr-only">Scrub the replay</span>
          <input type="range" min={0} max={REPLAY_DURATION} step={0.5} value={elapsed} onChange={(e) => seek(Number(e.target.value))} className="w-full accent-amber-500" />
        </label>
        <span className="text-xs font-semibold tabular-nums text-slate-400">
          {Math.floor(elapsed)}s / {REPLAY_DURATION}s
        </span>
        <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-bold text-slate-300">
          <input type="checkbox" checked={reduceMotion} onChange={(e) => setReduceMotion(e.target.checked)} className="h-4 w-4 accent-amber-500" />
          Reduce motion
        </label>
        {reduceMotion && (
          <button type="button" onClick={() => seek(REPLAY_DURATION)} className="rounded-lg border border-slate-500 px-3 py-2 text-xs font-bold text-slate-100 hover:bg-slate-800">
            Skip to the finished result
          </button>
        )}
      </div>

      <ol className="mt-5 flex flex-wrap gap-1.5" aria-label="Replay stages">
        {STAGES.map((stage, i) => (
          <li key={stage} className={`rounded-full px-3 py-1 text-xs font-black ${finished || i < stageIndex ? 'bg-emerald-400 text-emerald-950' : i === stageIndex && started ? 'bg-amber-500 text-slate-950' : 'bg-slate-800 text-slate-400 ring-1 ring-slate-700'}`}>
            {stage}
          </li>
        ))}
      </ol>
        </>
      )}
      <p aria-live="polite" className="mt-3 min-h-[1.5rem] text-sm font-semibold text-slate-100">
        {liveMode
          ? liveJob.phase === 'submitting'
            ? 'Sending your goal to Invicta…'
            : liveJob.phase === 'running'
              ? 'Your job is live — the crew is working it now, and this page follows the real run as it happens.'
              : liveJob.phase === 'staged'
                ? 'Your page is built and staged below — that preview is the actual page the crew made from your goal.'
                : (liveJob.note ?? 'This job did not finish — its record is below, and your goal carries into the trial.')
          : started
            ? (derived.current?.caption ?? '')
            : `Press play — Invicta will inspect the ${task.repoName} sample repo, build, test, and finish “${task.short}” while you watch.`}
      </p>

      <div className="mt-5 overflow-hidden rounded-3xl border border-slate-700 bg-slate-950 text-left">
        <p className="flex flex-wrap items-center gap-2 border-b border-slate-800 px-4 py-2.5 text-xs font-black uppercase tracking-widest text-slate-400">
          <Boxes className="h-4 w-4 text-amber-400" aria-hidden="true" /> The interactive 3D demo — the studio floor
          <span className="ml-auto text-[11px] font-bold normal-case tracking-normal text-slate-500">Drag to look around</span>
        </p>
        <div className="h-[280px] sm:h-[330px]">
          <InvictaSimScene station={floorStation} palette={null} animating={floorAnimating} delivered={floorDelivered} reducedMotion={reduceMotion} />
        </div>
        <p className="border-t border-slate-800 px-4 py-2.5 text-xs leading-5 text-slate-400">
          {liveMode
            ? 'Your job ticket flies to whoever is working on your real job — the plan step, the build, the check — and the finished page lands in the workspace. The floor below follows the job’s actual steps, not a script.'
            : 'Your job ticket flies to whoever is working — PARIS builds, ZORA checks, ELLIE supports, LIZZY polishes — and finished work lands in your workspace. Drive the replay below and watch the floor move with it.'}
        </p>
      </div>

      {liveMode && liveJob ? (
        <div className="mt-4 grid items-start gap-5 lg:grid-cols-2">
          <section aria-label="Your live demo job" className="overflow-hidden rounded-3xl border border-slate-700 bg-slate-950 text-left">
            <p className="flex items-center gap-2 border-b border-slate-800 px-4 py-2.5 text-xs font-black uppercase tracking-widest text-slate-400">
              <FolderOpen className="h-4 w-4 text-amber-400" aria-hidden="true" /> Your job — live
              <span className="ml-auto rounded-full bg-slate-800 px-2.5 py-1 text-[11px] font-black normal-case tracking-normal text-amber-200 ring-1 ring-slate-700">
                {liveJob.phase === 'submitting'
                  ? 'Sending…'
                  : liveJob.phase === 'running'
                    ? `Running${liveJob.runStatus ? ` · ${liveJob.runStatus}` : ''}`
                    : liveJob.phase === 'staged'
                      ? 'Staged for your preview'
                      : 'Did not finish'}
              </span>
            </p>
            <div className="px-4 py-3">
              <p className="text-xs font-black uppercase tracking-widest text-slate-500">Your goal, in your words</p>
              <p className="mt-1 text-sm font-semibold leading-6 text-slate-100">{liveJob.goal}</p>
              <p className="mt-4 text-xs font-black uppercase tracking-widest text-slate-500">The crew’s plan — real steps, real statuses</p>
              {liveJob.steps.length > 0 ? (
                <ol className="mt-2 space-y-2">
                  {liveJob.steps.map((s) => (
                    <li key={s.ordinal} className="flex items-start gap-2 text-sm text-slate-200">
                      {s.status === 'completed' ? (
                        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
                      ) : s.status === 'failed' ? (
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" aria-hidden="true" />
                      ) : (
                        <ChevronRight className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" aria-hidden="true" />
                      )}
                      <span>
                        <span className="font-semibold text-white">{s.name}</span>{' '}
                        <span className="text-xs font-bold text-slate-400">— {s.status}</span>
                      </span>
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="mt-2 text-sm leading-6 text-slate-400">
                  The crew is picking up your job — its plan appears here the moment work starts.
                </p>
              )}
              {liveJob.phase === 'staged' && liveJob.files && (
                <>
                  <p className="mt-4 text-xs font-black uppercase tracking-widest text-slate-500">Files the crew built</p>
                  <ul className="mt-2 space-y-1">
                    {liveJob.files.map((f) => (
                      <li key={f} className="flex items-center gap-1.5 text-xs font-semibold text-slate-200">
                        <FileCode2 className="h-3.5 w-3.5 shrink-0 text-amber-400" aria-hidden="true" />
                        <span className="truncate">{f}</span>
                      </li>
                    ))}
                  </ul>
                </>
              )}
              {liveJob.note && (
                <p className="mt-4 rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs leading-5 text-slate-300">
                  {liveJob.note}
                </p>
              )}
            </div>
          </section>

          <section aria-label="Live activity and your staged preview" className="rounded-3xl border border-slate-700 bg-slate-900 p-5 text-left">
            <p className="flex items-center gap-2 text-xs font-black uppercase tracking-widest text-slate-400">
              <ScrollText className="h-4 w-4 text-amber-400" aria-hidden="true" /> Live activity — from the job’s own record
            </p>
            {liveJob.events.length > 0 ? (
              <ol className="mt-4 space-y-2.5" aria-label="Live job events">
                {liveJob.events.slice(-10).map((ev) => (
                  <li key={ev.id} className="flex items-start gap-2 text-sm leading-6 text-slate-300">
                    {ev.level === 'error' || ev.level === 'warn' ? (
                      <AlertTriangle className="mt-1 h-4 w-4 shrink-0 text-amber-400" aria-hidden="true" />
                    ) : (
                      <CheckCircle2 className="mt-1 h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
                    )}
                    <span>{ev.message}</span>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="mt-4 text-sm leading-6 text-slate-400">
                Events from your job’s record appear here as the crew works — the plan, the build, and the readback check.
              </p>
            )}

            {liveJob.phase === 'staged' && (
              <div className="mt-5">
                <p className="text-xs font-black uppercase tracking-widest text-emerald-300">Your page — staged preview</p>
                <p className="mt-1.5 text-sm leading-6 text-slate-300">
                  This is the actual page the crew built from your goal, served from Invicta’s workspace — not a mockup.
                </p>
                <iframe
                  title="Your staged page — live preview"
                  src={`/api/apps/invicta/demo/jobs/${liveJob.runId}/preview?claim=${encodeURIComponent(liveJob.claimToken)}`}
                  className="mt-3 h-[420px] w-full rounded-2xl border border-slate-700 bg-white"
                  loading="lazy"
                />
                <p className="mt-2 text-xs leading-5 text-slate-400">
                  Preview only — the demo does not publish or export. Publishing your page live at its own URL is a step
                  inside the Studio when you’re ready.
                </p>
              </div>
            )}

            {(liveJob.phase === 'staged' || liveJob.phase === 'failed') && (
              <div className="mt-5 rounded-2xl border border-amber-500/40 bg-amber-500/5 p-4">
                <p className="text-sm font-black text-white">Keep going with this job</p>
                <p className="mt-1.5 text-sm leading-6 text-slate-300">
                  Start the free trial and this exact job moves into your own account — same files, same history — so you
                  can talk to it, change it, and keep building on it. The trial is 20 regular + 5 work credits or 14 days,
                  whichever runs out first. No card.
                </p>
                <a
                  href={liveTrialHref}
                  className="mt-3 inline-flex items-center justify-center gap-2 rounded-xl bg-amber-500 px-5 py-3 text-sm font-black text-slate-950 hover:bg-amber-400"
                >
                  Start my free trial — bring my job with me <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </a>
                <p className="mt-4 text-sm leading-6 text-slate-300">
                  When the trial’s credits or days run out, your account pauses — your work stays. Two doors, and your job
                  comes with you either way:
                </p>
                <ul className="mt-2 space-y-2 text-sm leading-6 text-slate-300">
                  <li>
                    <strong className="text-white">Add credits — no plan needed.</strong> Regular packs: 25 for $25 · 100 for
                    $100 · 250 for $250. Work credits: 25 for $50 · 100 for $200 · 250 for $500.{' '}
                    <a href="https://www.elevateforhumanity.org/store/apps/invicta?reason=credits" className="font-bold text-amber-300 underline">
                      Get credits
                    </a>
                  </li>
                  <li>
                    <strong className="text-white">Pick a plan.</strong> Personal $20/mo · Pro $60/mo · Business $120/mo.{' '}
                    <a href="https://www.elevateforhumanity.org/apps/invicta/studio" className="font-bold text-amber-300 underline">
                      See the plans in the Studio
                    </a>
                  </li>
                </ul>
              </div>
            )}
          </section>
        </div>
      ) : (
      <div className="mt-4 grid items-start gap-5 lg:grid-cols-2">
        <section aria-label="Sample repo and code editor" className="overflow-hidden rounded-3xl border border-slate-700 bg-slate-950 text-left">
          <p className="flex items-center gap-2 border-b border-slate-800 px-4 py-2.5 text-xs font-black uppercase tracking-widest text-slate-400">
            <FolderOpen className="h-4 w-4 text-amber-400" aria-hidden="true" /> Sample repo · {task.repoName}
          </p>
          <div className="grid sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
            <ul className="border-b border-slate-800 px-2 py-2 sm:border-b-0 sm:border-r" aria-label="Files in the sample repo">
              {task.files.map((f) => (
                <li key={f.path} className={`flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-semibold ${f.path === derived.openFile ? 'bg-amber-500/15 text-amber-200' : derived.openedFiles.has(f.path) ? 'text-slate-200' : 'text-slate-500'}`}>
                  <FileCode2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span className="truncate">{f.path}</span>
                  {f.path === derived.openFile && <span className="ml-auto shrink-0 text-[10px] font-black uppercase text-amber-400">open</span>}
                </li>
              ))}
            </ul>
            <div>
              <p className="border-b border-slate-800 px-4 py-2 text-xs font-bold text-slate-300">{derived.openFile}</p>
              <pre className="max-h-[340px] min-h-[220px] overflow-auto px-0 py-2 text-[12.5px] leading-6" aria-label={`Code in ${derived.openFile}`}>
                {derived.fileLines(derived.openFile).map((line, i) => (
                  <div key={i} className={`whitespace-pre-wrap px-4 ${line.kind === 'add' ? 'bg-emerald-500/10 text-emerald-300' : line.kind === 'del' ? 'bg-red-500/10 text-red-300 line-through decoration-red-400/60' : 'text-slate-300'}`}>
                    <span className="mr-2 inline-block w-3 text-right text-slate-600">{line.kind === 'add' ? '+' : line.kind === 'del' ? '−' : ' '}</span>
                    {line.text}
                  </div>
                ))}
                {playing && <div className="px-4 text-emerald-300">▌</div>}
              </pre>
            </div>
          </div>
          <div className="border-t border-slate-800">
            <p className="flex items-center gap-2 px-4 py-2 text-xs font-black uppercase tracking-widest text-slate-400">
              <TerminalSquare className="h-4 w-4 text-emerald-400" aria-hidden="true" /> Terminal
            </p>
            <pre className="max-h-[160px] min-h-[96px] overflow-auto px-4 pb-3 text-[12.5px] leading-6 text-emerald-200" aria-label="Terminal output">
              {derived.terminal.length ? derived.terminal.join('\n') : 'Terminal output appears here as the replay runs…'}
            </pre>
          </div>
        </section>

        <section aria-label="Invicta activity" className="rounded-3xl border border-slate-700 bg-slate-900 p-5 text-left">
          <p className="flex items-center gap-2 text-xs font-black uppercase tracking-widest text-slate-400">
            <ScrollText className="h-4 w-4 text-amber-400" aria-hidden="true" /> Invicta activity
            {derived.current && <span className="ml-auto rounded-full bg-slate-800 px-2.5 py-1 text-[11px] font-black normal-case tracking-normal text-amber-200 ring-1 ring-slate-700">{derived.current.agent}</span>}
          </p>

          {derived.plan.length > 0 && (
            <div className="mt-4">
              <p className="flex items-center gap-2 text-xs font-black uppercase tracking-widest text-slate-400"><ListChecks className="h-4 w-4" aria-hidden="true" /> The plan</p>
              <ul className="mt-2 space-y-1.5">
                {derived.plan.map((line) => (
                  <li key={line} className="flex items-start gap-2 text-sm text-slate-200">
                    <ChevronRight className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" aria-hidden="true" /> {line}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <ol className="mt-4 space-y-3" aria-label="Agent activity feed">
            {derived.visible.map((e, i) => (
              <li key={`${e.at}-${e.feedTitle}`} className={`rounded-2xl border p-3.5 ${i === derived.visible.length - 1 ? 'border-amber-500/50 bg-amber-500/5' : 'border-slate-700 bg-slate-800/50'}`}>
                <p className="flex items-center gap-2 text-sm font-black text-white">
                  {e.feedDetail.includes('→') ? <Handshake className="h-4 w-4 shrink-0 text-sky-300" aria-hidden="true" /> : <CheckCircle2 className="h-4 w-4 shrink-0 text-amber-400" aria-hidden="true" />}
                  {e.feedTitle}
                  <span className="ml-auto shrink-0 text-[11px] font-bold text-slate-400">{e.agent}</span>
                </p>
                <p className="mt-1 text-sm leading-6 text-slate-300">{e.feedDetail}</p>
              </li>
            ))}
            {!started && <li className="text-sm leading-6 text-slate-400">The plan, the agent handoffs, and the test results appear here — at the same time as the code changes on the left.</li>}
          </ol>

          {derived.tests.length > 0 && (
            <div className="mt-4">
              <p className="text-xs font-black uppercase tracking-widest text-slate-400">Tests</p>
              <ul className="mt-2 space-y-1.5">
                {derived.tests.map((t) => (
                  <li key={t.label} className="flex items-start gap-2 text-sm">
                    {t.result === 'pass' ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" /> : <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" aria-hidden="true" />}
                    <span className={t.result === 'pass' ? 'text-slate-200' : 'font-semibold text-amber-200'}>{t.label} — {t.result === 'pass' ? 'passed' : 'FAILED'}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {finished && (
            <div className="mt-5 rounded-2xl border border-emerald-400/50 bg-emerald-400/10 p-4" role="status" aria-label="Replay result">
              <p className="text-xs font-black uppercase tracking-widest text-emerald-300">Finished — reviewable result</p>
              <p className="mt-2 text-sm leading-6 text-slate-100">{task.result.summary}</p>
              <p className="mt-3 text-xs font-black uppercase tracking-widest text-slate-400">Files changed</p>
              <ul className="mt-1.5 space-y-1">
                {task.result.changed.map((c) => (
                  <li key={c.file} className="text-sm text-slate-200">
                    <span className="font-semibold text-white">{c.file}</span>{' '}
                    <span className="text-emerald-300">+{c.adds}</span> <span className="text-red-300">−{c.dels}</span>
                  </li>
                ))}
              </ul>
              <p className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-emerald-400 px-3 py-1 text-xs font-black text-emerald-950">
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" /> Tests: {task.result.testsPassed}/{task.result.testsTotal} passed
              </p>
            </div>
          )}
        </section>
      </div>
      )}

      <div className="mt-6 rounded-3xl border border-slate-700 bg-slate-900 p-5 text-left sm:p-6">
        <p className="text-base font-black text-white">{liveMode ? 'Your demo job is real — keep it going' : 'Run your own job for real'}</p>
        <p className="mt-1.5 text-sm leading-6 text-slate-300">
          {liveMode
            ? 'The job above is a real Invicta job, built from your goal and staged in Invicta’s workspace. Start the free trial and it moves into your own account — same job, same files — so you keep building on it instead of starting over.'
            : finished
              ? 'That was a demo replay with sample data. Type your own goal above and the crew runs it as a real job right here — or start the trial and the task you picked comes with you as your first job.'
              : 'The samples use sample data. Type your own goal above and the crew runs it as a real job right here — or start the trial and the task you pick comes with you as your first job.'}
        </p>
        <div className="mt-4 flex flex-wrap gap-2">
          <a href={liveMode ? liveTrialHref : trialHref} className="inline-flex items-center justify-center gap-2 rounded-xl bg-amber-500 px-5 py-3.5 text-base font-black text-slate-950 hover:bg-amber-400">
            Start my free trial — 20 + 5 credits or 14 days, whichever comes first <ArrowRight className="h-5 w-5" aria-hidden="true" />
          </a>
          <a href="https://www.elevateforhumanity.org/apps/invicta#get-the-app" className="inline-flex items-center justify-center gap-2 rounded-xl border-2 border-slate-500 px-5 py-3 text-sm font-black text-white hover:bg-slate-800">
            <Download className="h-4 w-4" aria-hidden="true" /> Download the app
          </a>
        </div>
      </div>

      <p className="mt-4 text-xs leading-5 text-slate-400">
        The three sample tasks are recorded replays — simulated files, code, terminal output, and test results, shown the
        way a real Invicta run presents them in the studio. A goal you type runs as a real job in Invicta’s demo
        workspace, and its preview is the actual page the crew built. Your own projects live in your account, in the
        trial and the plans.
      </p>
    </div>
  );
}
