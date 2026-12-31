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
 * Honest by construction: this is a DEMO REPLAY of simulated
 * sample data, labeled as such on the panel itself. No claim is
 * made that a real sandbox ran. Nothing is submitted anywhere —
 * the chosen task travels into the studio only when the visitor
 * taps the separate trial call to action, carried in the link
 * as their first trial job (the same trial_job wiring the
 * studio page already reads — verified at both ends).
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
 * The free-text goal box (owner-approved Dec 31, 2026): beside
 * the sample tasks, a visitor can type their OWN goal and hand
 * it to the same replay machinery (buildCustomTask below). The
 * honest boundary, stated on the panel: for a goal the demo has
 * no sample for, the crew demonstrably does the first real thing
 * Invicta does with any goal — turns it into a checked, buildable
 * job brief (goal verbatim → steps → a done-test ZORA can check).
 * The demo builds the brief, never a pretend finished product,
 * and no backend job runs. The goal text itself is rendered
 * everywhere as plain React text — never as markup.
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
/* The visitor's own goal (owner-approved Dec 31, 2026).              */
/*                                                                    */
/* The three tasks above are samples with sample code. A typed goal   */
/* has no sample, so its replay demonstrates the first thing the      */
/* real Studio does with ANY goal: ELLIE logs it word for word,       */
/* PARIS turns it into a buildable brief (steps the crew can work),   */
/* ZORA checks the brief — and hands it back when the done-test is    */
/* missing, the one gap every raw one-line goal has — PARIS completes */
/* the brief at its source, ZORA re-verifies, LIZZY delivers the      */
/* brief staged for approval. The goal text rides the ticket through  */
/* the same stations (the floor reads the working agent off these     */
/* same events) and is the job's title across the panels. It is       */
/* carried no further than the structure honestly goes: the demo      */
/* builds the brief, not a pretend product, and the result panel      */
/* says exactly that.                                                 */
/* ------------------------------------------------------------------ */

export const GOAL_MAX_LENGTH = 160;

function buildCustomTask(rawGoal: string): SampleTask | null {
  const goal = rawGoal.replace(/\s+/g, ' ').trim().slice(0, GOAL_MAX_LENGTH);
  if (!goal) return null;
  const short = goal.length > 56 ? `${goal.slice(0, 56).trimEnd()}…` : goal;
  return {
    id: 'custom',
    label: goal,
    short,
    repoName: 'your-job',
    files: [
      {
        path: 'JOB.md',
        initial: [
          ctx('# Your job — in your words'),
          ctx(goal),
          ctx(''),
          ctx('Status: received. No steps yet — PARIS is up.'),
          ctx('Done means: not set yet.'),
        ],
      },
    ],
    events: [
      {
        at: 0, dur: 3, stage: 'Inspect', caption: 'ELLIE logs your goal word for word and opens the job.',
        agent: 'ELLIE · Support', file: 'JOB.md',
        feedTitle: 'Job received — your goal, in your words',
        feedDetail: `ELLIE logged “${goal}” exactly as you typed it and opened a demo workspace for the crew. Nothing was sent anywhere — this run stays on this page.`,
        terminal: ['$ invicta run — your goal (demo workspace)', '✓ job received — your words, word for word'],
      },
      {
        at: 3, dur: 4, stage: 'Plan', caption: 'PARIS publishes the plan — your goal, broken into steps.',
        agent: 'PARIS · Engineering lead',
        feedTitle: 'Plan published', feedDetail: 'PARIS → ELLIE, LIZZY, ZORA: the build order below is shared with the whole crew. ZORA will check the finished work against your goal — nothing ships on PARIS’s say-so.',
        plan: [
          `The goal, exactly as you wrote it: “${goal}”`,
          'Scope the smallest version that does the job',
          'Build it in the open, where you can watch it happen',
          'ZORA checks the result against the goal before delivery',
          'Staged for your approval — nothing ships without it',
        ],
      },
      {
        at: 7, dur: 6, stage: 'Build', caption: 'PARIS writes the job brief — watch JOB.md on the left.',
        agent: 'PARIS · Engineering lead', file: 'JOB.md',
        feedTitle: 'Writing the job brief', feedDetail: 'PARIS is writing JOB.md: your goal at the top, then the steps the crew will work, in order. In the real Studio this brief is what every agent reads before touching your project.',
        addLines: [
          add(''),
          add('## The crew’s steps'),
          add('1. Scope it — the smallest version that does the job'),
          add('2. Build it in the open, step by step'),
          add('3. ZORA checks it against the goal above'),
          add('4. Staged for your approval — nothing ships without it'),
        ],
        terminal: ['$ edit JOB.md', '+6 lines — your goal, turned into a buildable brief'],
      },
      {
        at: 13, dur: 5, stage: 'Test', caption: 'ZORA checks the brief — one thing is missing. Watch the test board.',
        agent: 'ZORA · QA & compliance', file: 'JOB.md',
        feedTitle: 'ZORA is checking the brief', feedDetail: 'Your goal is recorded word for word and every step traces back to it — but the brief never says how anyone will know the job is done. ZORA hands it back: a goal with no done-test is how work drifts.',
        terminal: ['$ invicta check — job brief', '✗ brief names how “done” is judged', '✓ goal recorded word for word', '✓ every step traces back to the goal', 'Checks: 1 failed, 2 passed'],
        tests: [
          { label: 'Goal recorded word for word', result: 'pass' },
          { label: 'Every step traces back to the goal', result: 'pass' },
          { label: 'Brief names how “done” is judged', result: 'fail' },
        ],
      },
      {
        at: 18, dur: 5, stage: 'Fix', caption: 'PARIS completes the brief at its source — the done-test goes into JOB.md itself.',
        agent: 'PARIS · Engineering lead', file: 'JOB.md',
        feedTitle: 'Root-cause fix', feedDetail: 'ZORA → PARIS: the missing done-test is written into JOB.md — the one file the whole crew reads — so the check re-runs against the same brief, not a side note.',
        addLines: [
          del('Done means: not set yet.'),
          add('Done means: the steps above are built, ZORA’s checks'),
          add('pass, and you have reviewed and approved the result.'),
        ],
        terminal: ['$ edit JOB.md', '+2 −1 lines — done-test written into the brief'],
      },
      {
        at: 23, dur: 5, stage: 'Test', caption: 'ZORA re-runs every brief check — all green.',
        agent: 'ZORA · QA & compliance', file: 'JOB.md',
        feedTitle: 'Re-verified', feedDetail: 'ZORA re-ran the full brief check after the fix — not just the failing line. All 3 pass.',
        terminal: ['$ invicta check — job brief', 'PASS — brief complete', 'Checks: 3 passed, 3 total'],
        tests: [
          { label: 'Goal recorded word for word', result: 'pass' },
          { label: 'Every step traces back to the goal', result: 'pass' },
          { label: 'Brief names how “done” is judged', result: 'pass' },
        ],
      },
      {
        at: 28, dur: 10, stage: 'Deliver', caption: 'LIZZY packages the brief — the finished demonstration is on the right.',
        agent: 'LIZZY · Admin & media',
        feedTitle: 'Brief delivered — staged for your approval', feedDetail: 'LIZZY packaged your goal as a checked, buildable job brief — the result below. Carry it into the trial and the crew runs this same flow on the real job, in your own accounts.',
      },
    ],
    result: {
      summary: `Your goal — “${goal}” — as a checked job brief: your words at the top, the crew’s steps under it, and a done-test the finished work has to pass. This demo built the brief, not the product — nothing was made from your goal here. In the trial, the crew runs this same flow on the real job, in your own accounts.`,
      changed: [{ file: 'JOB.md', adds: 8, dels: 1 }],
      testsPassed: 3,
      testsTotal: 3,
    },
  };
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

  // The visitor's own goal: typed text becomes a task built by
  // buildCustomTask and driven through the exact same replay
  // state as a sample — no parallel demo. It stays on this page;
  // it travels only via the trial link below, like a sample pick.
  const [goalDraft, setGoalDraft] = useState('');
  const [customTask, setCustomTask] = useState<SampleTask | null>(null);

  const submitGoal = useCallback(
    (e: FormEvent<HTMLFormElement>) => {
      e.preventDefault();
      const built = buildCustomTask(goalDraft);
      if (!built) return;
      setCustomTask(built);
      pickTask(built);
    },
    [goalDraft, pickTask],
  );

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

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        <span className="rounded-full bg-amber-500 px-3 py-1 text-xs font-black text-slate-950">DEMO REPLAY</span>
        <p className="text-sm text-slate-300">
          Simulated sample data — not a live run and not a real sandbox. Nothing is submitted.
        </p>
      </div>

      <div className="mt-5" role="group" aria-label="Choose a sample task or type your own goal">
        <p className="text-xs font-black uppercase tracking-widest text-slate-400">1 · Choose a harmless sample task — or hand the crew your own goal</p>
        <div className="mt-2 flex flex-wrap gap-2">
          {TASKS.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => pickTask(t)}
              aria-pressed={task.id === t.id}
              className={`rounded-xl border px-4 py-2.5 text-sm font-bold transition ${
                task.id === t.id
                  ? 'border-amber-400 bg-amber-500/15 text-amber-200'
                  : 'border-slate-600 bg-slate-800 text-slate-200 hover:border-slate-400'
              }`}
            >
              {t.label}
            </button>
          ))}
          {customTask && (
            <button
              key={customTask.id}
              type="button"
              onClick={() => pickTask(customTask)}
              aria-pressed={task.id === 'custom'}
              className={`max-w-full truncate rounded-xl border px-4 py-2.5 text-sm font-bold transition ${
                task.id === 'custom'
                  ? 'border-amber-400 bg-amber-500/15 text-amber-200'
                  : 'border-slate-600 bg-slate-800 text-slate-200 hover:border-slate-400'
              }`}
            >
              Your goal: {customTask.short}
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
            maxLength={GOAL_MAX_LENGTH}
            placeholder="Type your own goal — e.g. “A page where my clients can book and pay”"
            className="min-w-[240px] flex-1 rounded-xl border border-slate-600 bg-slate-900 px-4 py-2.5 text-sm font-semibold text-slate-100 placeholder:font-normal placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
          />
          <button
            type="submit"
            disabled={!goalDraft.trim()}
            className="rounded-xl bg-amber-500 px-4 py-2.5 text-sm font-black text-slate-950 transition hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-40"
          >
            Hand it to the crew
          </button>
        </form>
        <p className="mt-2 text-xs leading-5 text-slate-400">
          Typing here sends nothing anywhere — the demo works your goal on this page only, into a checked job brief (not a finished product). It travels
          only if you tap the trial button below, as your first trial job.
        </p>
      </div>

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
      <p aria-live="polite" className="mt-3 min-h-[1.5rem] text-sm font-semibold text-slate-100">
        {started
          ? (derived.current?.caption ?? '')
          : task.id === 'custom'
            ? `Press play — the crew takes your goal from one line to a checked, buildable job brief while you watch: logged word for word, planned, checked, and staged for your approval.`
            : `Press play — Invicta will inspect the ${task.repoName} sample repo, build, test, and finish “${task.short}” while you watch.`}
      </p>

      <div className="mt-5 overflow-hidden rounded-3xl border border-slate-700 bg-slate-950 text-left">
        <p className="flex flex-wrap items-center gap-2 border-b border-slate-800 px-4 py-2.5 text-xs font-black uppercase tracking-widest text-slate-400">
          <Boxes className="h-4 w-4 text-amber-400" aria-hidden="true" /> The interactive 3D demo — the studio floor
          <span className="ml-auto text-[11px] font-bold normal-case tracking-normal text-slate-500">Drag to look around</span>
        </p>
        <div className="h-[280px] sm:h-[330px]">
          <InvictaSimScene station={sceneStation} palette={null} animating={playing} delivered={finished} reducedMotion={reduceMotion} />
        </div>
        <p className="border-t border-slate-800 px-4 py-2.5 text-xs leading-5 text-slate-400">
          Your job ticket flies to whoever is working — PARIS builds, ZORA checks, ELLIE supports, LIZZY polishes — and finished work lands in your workspace. Drive the replay below and watch the floor move with it.
        </p>
      </div>

      <div className="mt-4 grid items-start gap-5 lg:grid-cols-2">
        <section aria-label="Sample repo and code editor" className="overflow-hidden rounded-3xl border border-slate-700 bg-slate-950 text-left">
          <p className="flex items-center gap-2 border-b border-slate-800 px-4 py-2.5 text-xs font-black uppercase tracking-widest text-slate-400">
            <FolderOpen className="h-4 w-4 text-amber-400" aria-hidden="true" /> {task.id === 'custom' ? 'Demo workspace' : 'Sample repo'} · {task.repoName}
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

      <div className="mt-6 rounded-3xl border border-slate-700 bg-slate-900 p-5 text-left sm:p-6">
        <p className="text-base font-black text-white">Run your own job for real</p>
        <p className="mt-1.5 text-sm leading-6 text-slate-300">
          {finished
            ? 'That was a demo replay with sample data. In the trial, this same flow runs on your real job, in your own accounts — and the task you picked above comes with you as your first job.'
            : 'This replay uses sample data. Your real job runs in the trial, in your own accounts — and the task you pick above comes with you as your first job.'}
        </p>
        <div className="mt-4 flex flex-wrap gap-2">
          <a href={trialHref} className="inline-flex items-center justify-center gap-2 rounded-xl bg-amber-500 px-5 py-3.5 text-base font-black text-slate-950 hover:bg-amber-400">
            Try it out for free — start my 14-day trial <ArrowRight className="h-5 w-5" aria-hidden="true" />
          </a>
          <a href="https://www.elevateforhumanity.org/apps/invicta#get-the-app" className="inline-flex items-center justify-center gap-2 rounded-xl border-2 border-slate-500 px-5 py-3 text-sm font-black text-white hover:bg-slate-800">
            <Download className="h-4 w-4" aria-hidden="true" /> Download the app
          </a>
        </div>
      </div>

      <p className="mt-4 text-xs leading-5 text-slate-400">
        Demo replay — simulated sample tasks, files, code, terminal output, and test results, shown the way a real
        Invicta run presents them in the studio. Your real job runs in the trial, in your own accounts.
      </p>
    </div>
  );
}
