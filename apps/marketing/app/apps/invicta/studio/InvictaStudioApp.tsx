'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { INVICTA_CREDIT_COSTS, INVICTA_WORK_CREDITS_BUY_CTA, invictaInsufficientCreditsCta } from '@/lib/invicta/credit-policy';
import { INVICTA_ADDENDUM_VERSION, INVICTA_GRADES } from '@/lib/invicta/addendum';
import {
  INVICTA_INTENSITIES,
  INVICTA_MODELS,
  invictaCreditRate,
  type InvictaIntensity,
  type InvictaModelId,
} from '@/lib/invicta/model-catalog';
import {
  INVICTA_ENVIRONMENTS,
  type InvictaEnvironmentId,
} from '@/lib/invicta/environments';
import { InvictaLiveView } from '@/apps/marketing/components/invicta/InvictaLiveView';
import { InvictaReplayView } from '@/apps/marketing/components/invicta/InvictaReplayView';
import {
  InvictaVoiceControls,
  type InvictaVoiceApi,
} from '@/apps/marketing/components/invicta/InvictaVoiceControls';
import type { VoiceProgressSnapshot } from '@/lib/invicta/voice-narration';
import {
  invictaDeliveryBranchUrl,
  invictaDeliveryCommitUrl,
  parseInvictaDelivery,
  parseInvictaPlatformDelivery,
} from '@/lib/invicta/delivery';
import { invictaStudioDoor } from '@/lib/invicta/studio-door';

/**
 * Ledger operation recorded by lib/invicta/grade-upgrade.ts when a site
 * is automatically upgraded to the next grade. That module is
 * server-only, so the operation string is mirrored here for display.
 */
const GRADE_UPGRADE_OPERATION = 'grade_auto_upgrade';

/**
 * Credit-history labels in the customer's words, never the ledger's
 * internal operation codes. Known operations get their plain names;
 * anything new falls back to a de-snaked, capitalized rendering so a
 * raw code like `trial_grant` can never reach the customer verbatim.
 */
const LEDGER_OPERATION_LABELS: Record<string, string> = {
  trial_grant: 'Trial grant',
  studio_job: 'Studio job',
  browser_job: 'Browser job',
  credit_purchase: 'Credit pack purchase',
  purchase: 'Purchase',
  subscription_grant: 'Plan credits',
  plan_grant: 'Plan credits',
  refund: 'Refund',
  adjustment: 'Adjustment',
};

function humanizeLedgerToken(value: unknown): string {
  if (typeof value !== 'string' || !value) return '';
  const mapped = LEDGER_OPERATION_LABELS[value];
  if (mapped) return mapped;
  const words = value.replace(/[_-]+/g, ' ').trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : '';
}

type AccessProp = {
  allowed: boolean;
  isAdmin: boolean;
  plan: string;
  status: string;
  reason: string | null;
  upgradeUrl: string | null;
};

type SubscriptionProp = {
  status: string;
  plan: string;
  trialEndsAt: string | null;
  currentPeriodEnd: string | null;
} | null;

type JobSummary = {
  id: string;
  goal: string;
  kind?: 'studio' | 'browser';
  tier?: string | null;
  model?: string | null;
  intensity?: string | null;
  environment?: string | null;
  status: string;
  waiting?: { missing: string[]; resumeAvailable: boolean } | null;
  preview_url: string | null;
  created_at: string;
  completed_at: string | null;
  steps: { total: number; byStatus: Record<string, number>; completed: number };
};

type PreferencesState = {
  defaultModel: InvictaModelId;
  defaultIntensity: InvictaIntensity;
  defaultEnvironment: InvictaEnvironmentId;
  favoriteModels: InvictaModelId[];
  workspaceEnvironments: Record<string, InvictaEnvironmentId>;
} | null;

type JobsResponse = {
  jobs: JobSummary[];
  candidateEnabled?: boolean;
  creditBalance: number | null;
  access: AccessProp & { reason?: string };
  preferences?: PreferencesState;
  sessions?: { active: number; limit: number | null } | null;
};

type JobDetail = {
  run: JobSummary & { result: unknown; failure: unknown };
  kind?: 'studio' | 'browser';
  browser?: {
    tier: string;
    state: string;
    vaultLoginNamed: boolean;
    pendingConfirmation: { id: string; summary: string; url: string; requestedAt: string } | null;
  } | null;
  steps: Array<{
    id: string;
    ordinal: number;
    name: string;
    specialist: string | null;
    status: string;
    attempts: number;
    error: unknown;
  }>;
  events: Array<{
    id: number;
    event_type: string;
    level: string;
    message: string;
    created_at: string;
  }>;
  artifacts: Array<{ id: string; name: string; artifact_type: string; status: string; uri: string | null }>;
};

type WorkspaceState = {
  status: string;
  ready: boolean;
  githubConnected: boolean;
  githubRepoFullName: string | null;
  githubRepoUrl: string | null;
  supabaseConnected: boolean;
  supabaseProjectRef: string | null;
  supabaseProjectName: string | null;
  lastError: string | null;
  updatedAt: string;
} | null;

type GradeState = {
  gradeName: string;
  planSlug: string;
  ceiling: number;
  consumedThisPeriod: number;
  nextGradeName: string | null;
  nextPlanPriceCents: number | null;
} | null;

type AccountResponse = {
  creditBalance: number | null;
  /** The work purse (the Browser's credits) — a separate balance, never pooled. */
  workCreditBalance: number | null;
  /** Take-away entitlement (Pro / Business only), decided server-side in lib/invicta/take-away.ts. */
  takeAway: {
    allowed: boolean;
    plan: string;
    status: string;
    reason: string | null;
    upgradeUrl: string | null;
  } | null;
  /** In-product credit alerts (weekly replenish receipts), newest first. */
  creditAlerts?: Array<{
    id: string;
    kind: string;
    message: string;
    regularAdded: number;
    workAdded: number;
    nextReplenishAt: string;
    createdAt: string;
  }>;
  /** Weekly replenish state for Pro / Business (null on other plans). */
  replenish?: {
    eligible: boolean;
    regularRefillTo: number;
    workRefillTo: number;
    nextReplenishAt: string | null;
  } | null;
  grade: GradeState;
  workspace: WorkspaceState;
  creditLedger: Array<{
    id: string;
    operation: string;
    credits_delta: number;
    balance_after: number;
    source: string;
    metadata: Record<string, unknown> | null;
    created_at: string;
  }>;
  connections: Array<{
    provider: string;
    displayName: string;
    blurb: string;
    platformConfigured: boolean;
    connection: {
      status: string;
      accountLogin: string | null;
      accountName: string | null;
      connectedAt: string;
    } | null;
  }>;
  billingUrl: string;
  planUrl: string;
  preferences?: PreferencesState;
};

const TERMINAL_JOB_STATUSES = new Set(['completed', 'failed', 'canceled']);
const POLL_INTERVAL_MS = 8000;

/**
 * Credit costs come from the policy module, never literals. The
 * browser_job rate is read through a record view: until that key is
 * present in INVICTA_CREDIT_COSTS, browser jobs show as not yet enabled
 * here and the API refuses them (503) rather than mis-charging.
 */
const CREDIT_COSTS = INVICTA_CREDIT_COSTS as Record<string, number | undefined>;
const STUDIO_JOB_COST = CREDIT_COSTS.studio_job;
const BROWSER_JOB_COST = CREDIT_COSTS.browser_job;

function modelName(id: string | null | undefined): string | null {
  if (!id) return null;
  return INVICTA_MODELS.find((model) => model.id === id)?.name ?? null;
}

function environmentName(id: string | null | undefined): string | null {
  if (!id) return null;
  return INVICTA_ENVIRONMENTS.find((env) => env.id === id)?.name ?? null;
}

function formatDate(value: string | null): string {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString();
}

function formatPriceCents(cents: number): string {
  return cents % 100 === 0 ? `$${cents / 100}` : `$${(cents / 100).toFixed(2)}`;
}

function daysUntil(value: string | null): number | null {
  if (!value) return null;
  const ms = new Date(value).getTime() - Date.now();
  if (!Number.isFinite(ms)) return null;
  return Math.max(0, Math.ceil(ms / (1000 * 60 * 60 * 24)));
}

function gatedCopy(reason: string | null): { title: string; body: string } {
  switch (reason) {
    case 'trial_scheduled':
      return {
        title: 'Your Invicta trial starts today',
        body: 'You signed up during pre-launch, and Invicta launched on December 27, 2026 — so your 14-day free trial, with its 20 build credits and 5 Browser work credits, begins in full today. Reload in a moment and studio jobs will be open.',
      };
    case 'trial_expired':
      return {
        title: 'Your Invicta free trial has ended',
        body: 'Your trial window closed, so your account is shut down — nothing runs until you choose a way forward. Add credits to keep going, or upgrade to a full plan. Your jobs and run history stay on your account either way.',
      };
    case 'inactive':
      return {
        title: 'Your Invicta plan is inactive',
        body: 'Studio jobs need an active Invicta plan. Reactivate or choose a plan to direct new jobs again — your existing jobs and run history stay on your account.',
      };
    case 'billing_verification_unavailable':
      return {
        title: 'Billing verification is temporarily unavailable',
        body: 'We could not verify your Invicta plan just now. No jobs were started. Check your billing, then reload this page.',
      };
    default:
      return {
        title: 'Invicta needs a plan or a free trial',
        body: 'Invicta is Elevate\u2019s autonomous coding studio. Start the free trial or subscribe to direct your first job — every run is metered in credits and fully inspectable.',
      };
  }
}

function ElapsedTimer({ fromIso, toIso }: { fromIso: string; toIso: string | null }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (toIso) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [toIso]);
  const end = toIso ? new Date(toIso).getTime() : now;
  const secs = Math.max(0, Math.floor((end - new Date(fromIso).getTime()) / 1000));
  const hours = Math.floor(secs / 3600);
  const minutes = Math.floor((secs % 3600) / 60);
  const seconds = secs % 60;
  return (
    <span>
      {hours > 0 ? `${hours}h ` : ''}
      {minutes}m {String(seconds).padStart(2, '0')}s
    </span>
  );
}

function missionStatusWord(status: string): string {
  if (status === 'completed' || status === 'succeeded' || status === 'verified') return 'Done';
  if (status === 'running' || status === 'in_progress' || status === 'claimed' || status === 'executing') return 'In progress';
  if (status === 'failed') return 'Failed';
  if (status === 'skipped') return 'Skipped';
  return 'Not started';
}

type DiffLineView = { kind: 'context' | 'add' | 'remove' | 'marker'; text: string };
type DiffHunkView = {
  index: number;
  header: string;
  lines: DiffLineView[];
  decision: 'kept' | 'rejected' | null;
};
type DiffFileView = {
  path: string;
  status: string;
  blobSha: string | null;
  hunks: DiffHunkView[] | null;
};
type DiffView = {
  delivery: {
    repo: string;
    branch: string;
    baseSha: string;
    commit: string;
    head: string;
    applied: { commit: string; rejectedHunks: number; at: string } | null;
  };
  files: DiffFileView[];
};

/**
 * Per-hunk review of a job's staged delivery (gap build-out,
 * Dec 27, 2026). The diff itself is read at view time from the
 * customer's own repository by the diff route — the platform never
 * stores customer source; what persists is the customer's decisions
 * and, when they apply rejections, the new branch commit the route
 * writes and verifies. Self-contained: renders nothing when the job
 * has no staged delivery.
 */
function DeliveryHunks({ runId }: { runId: string }) {
  const [view, setView] = useState<DiffView | null>(null);
  const [phase, setPhase] = useState<'loading' | 'ready' | 'hidden' | 'error'>('loading');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/apps/invicta/jobs/${runId}/diff`, { cache: 'no-store' });
      if (res.status === 409) {
        setPhase('hidden');
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(typeof data?.error === 'string' ? data.error : 'The changes could not be loaded.');
      }
      setView(data as DiffView);
      setPhase('ready');
    } catch (cause) {
      setPhase('error');
      setError(cause instanceof Error ? cause.message : 'The changes could not be loaded.');
    }
  }, [runId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function decide(path: string, hunkIndex: number, decision: 'kept' | 'rejected') {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/apps/invicta/jobs/${runId}/diff`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'decide', path, hunkIndex, decision }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(typeof data?.error === 'string' ? data.error : 'Your decision could not be recorded.');
      }
      setView((current) =>
        current
          ? {
              ...current,
              files: current.files.map((file) =>
                file.path !== path
                  ? file
                  : {
                      ...file,
                      hunks: file.hunks?.map((hunk) =>
                        hunk.index === hunkIndex ? { ...hunk, decision } : hunk,
                      ) ?? null,
                    },
              ),
            }
          : current,
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Your decision could not be recorded.');
    } finally {
      setBusy(false);
    }
  }

  async function applyRejections() {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/apps/invicta/jobs/${runId}/diff`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'apply' }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(typeof data?.error === 'string' ? data.error : 'The rejected changes could not be applied.');
      }
      const commit = typeof data?.applied?.commit === 'string' ? data.applied.commit : '';
      setNotice(
        `Rejections applied — the branch now sits at commit ${commit.slice(0, 10)} with only the changes you kept.`,
      );
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The rejected changes could not be applied.');
    } finally {
      setBusy(false);
    }
  }

  if (phase === 'hidden') return null;
  if (phase === 'loading') {
    return <p className="text-sm text-neutral-500">Loading the changes…</p>;
  }
  if (phase === 'error' || !view) {
    return (
      <div>
        <h3 className="text-sm font-semibold text-neutral-900">Review the changes</h3>
        <p className="mt-1 text-sm text-red-700">{error ?? 'The changes could not be loaded.'}</p>
        <button
          type="button"
          onClick={() => void load()}
          className="mt-2 rounded-full border border-neutral-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-neutral-800"
        >
          Try again
        </button>
      </div>
    );
  }

  const rejectedCount = view.files.reduce(
    (total, file) =>
      total + (file.hunks?.filter((hunk) => hunk.decision === 'rejected').length ?? 0),
    0,
  );

  return (
    <div>
      <h3 className="text-sm font-semibold text-neutral-900">Review the changes, piece by piece</h3>
      <p className="mt-1 text-sm text-neutral-600">
        Each block below is one change the job made. Keep the ones you want; reject the ones you
        don&apos;t, then apply — the branch is rewritten with only the kept changes, as a new commit
        you can see in your repository.
      </p>
      {view.delivery.applied && (
        <p className="mt-1 text-xs text-neutral-500">
          Rejections were applied {formatDate(view.delivery.applied.at)} — current commit{' '}
          {view.delivery.head.slice(0, 10)}.
        </p>
      )}
      <div className="mt-3 space-y-4">
        {view.files.map((file) => (
          <div key={file.path}>
            <p className="text-sm font-medium text-neutral-900">
              {file.path}{' '}
              <span className="text-xs font-normal text-neutral-500">
                {file.status}
                {file.blobSha ? ` · ${file.blobSha.slice(0, 10)}` : ' · removed'}
              </span>
            </p>
            {file.hunks === null ? (
              <p className="mt-1 text-xs text-neutral-500">
                This file&apos;s changes could not be shown line by line.
              </p>
            ) : (
              <div className="mt-2 space-y-3">
                {file.hunks.map((hunk) => (
                  <div key={hunk.index} className="overflow-hidden rounded-lg border border-neutral-200">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-100 px-3 py-1.5">
                      <span className="font-mono text-xs text-neutral-500">{hunk.header}</span>
                      <span className="flex items-center gap-1.5">
                        {hunk.decision && (
                          <span className="text-xs font-medium text-neutral-500">
                            {hunk.decision === 'kept' ? 'Kept' : 'Rejected'}
                          </span>
                        )}
                        <button
                          type="button"
                          disabled={busy || hunk.decision === 'kept'}
                          onClick={() => void decide(file.path, hunk.index, 'kept')}
                          className="rounded-full bg-neutral-900 px-2.5 py-1 text-[11px] font-semibold text-white disabled:opacity-40"
                        >
                          Keep
                        </button>
                        <button
                          type="button"
                          disabled={busy || hunk.decision === 'rejected'}
                          onClick={() => void decide(file.path, hunk.index, 'rejected')}
                          className="rounded-full border border-neutral-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-neutral-800 disabled:opacity-40"
                        >
                          Reject
                        </button>
                      </span>
                    </div>
                    <pre className="overflow-x-auto px-0 py-1 font-mono text-xs leading-relaxed">
                      {hunk.lines.map((line, lineIndex) => (
                        <div
                          key={lineIndex}
                          className={
                            line.kind === 'add'
                              ? 'bg-emerald-50 px-3 text-emerald-900'
                              : line.kind === 'remove'
                                ? 'bg-red-50 px-3 text-red-900'
                                : line.kind === 'marker'
                                  ? 'px-3 text-neutral-400'
                                  : 'px-3 text-neutral-600'
                          }
                        >
                          {line.kind === 'add' ? '+ ' : line.kind === 'remove' ? '− ' : '  '}
                          {line.text}
                        </div>
                      ))}
                    </pre>
                  </div>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>
      {rejectedCount > 0 && (
        <button
          type="button"
          disabled={busy}
          onClick={() => void applyRejections()}
          className="mt-3 rounded-full bg-neutral-900 px-3.5 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
        >
          Apply rejections — rewrite the branch without {rejectedCount} rejected change
          {rejectedCount === 1 ? '' : 's'}
        </button>
      )}
      {notice && <p className="mt-2 text-sm text-emerald-800">{notice}</p>}
      {error && <p className="mt-2 text-sm text-red-700">{error}</p>}
    </div>
  );
}

/**
 * A work-tier browser job parked at a payment step (Dec 27, 2026).
 * The executor never finishes a purchase or payment on its own —
 * it stops at the step and waits here, in the job's own ledger,
 * for the customer's confirmation of exactly that step. Confirming
 * records the decision on the run's event ledger through the
 * confirm-payment route; the job then resumes on its own and
 * completes only the step named. Self-contained: renders nothing
 * when no step is waiting.
 */
function BrowserPaymentConfirmation({
  runId,
  pending,
}: {
  runId: string;
  pending: { id: string; summary: string; url: string; requestedAt: string };
}) {
  const [busy, setBusy] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function confirm() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/apps/invicta/jobs/${runId}/confirm-payment`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirmationId: pending.id }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(typeof data?.error === 'string' ? data.error : 'Your confirmation could not be recorded.');
      }
      setConfirmed(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Your confirmation could not be recorded.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-lg bg-amber-50 px-3 py-3 ring-1 ring-amber-200">
      <h3 className="text-sm font-semibold text-amber-900">This job is waiting for you — a payment step</h3>
      <p className="mt-1 text-sm text-amber-900">{pending.summary}</p>
      <p className="mt-0.5 text-xs text-amber-800">
        At {pending.url} · Invicta stopped before this step. It never finishes a purchase or payment
        without your own confirmation of that exact step.
      </p>
      {confirmed ? (
        <p className="mt-2 text-sm font-medium text-emerald-800" role="status">
          Confirmed — the job is resuming and will complete only this step. Any further payment step
          stops for you again.
        </p>
      ) : (
        <button
          type="button"
          disabled={busy}
          onClick={() => void confirm()}
          className="mt-2 rounded-full bg-neutral-900 px-3.5 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
        >
          {busy ? 'Recording…' : 'Confirm this payment step'}
        </button>
      )}
      {error && <p className="mt-2 text-sm text-red-700">{error}</p>}
    </div>
  );
}

export function InvictaStudioApp({
  userEmail,
  access,
  subscription,
  initialGoal,
}: {
  userEmail: string;
  access: AccessProp;
  subscription: SubscriptionProp;
  initialGoal?: string;
}) {
  const [jobs, setJobs] = useState<JobSummary[]>([]);
  const [creditBalance, setCreditBalance] = useState<number | null>(null);
  const [account, setAccount] = useState<AccountResponse | null>(null);
  // Which door this customer gets (owner's screen critique, Dec 28,
  // 2026; the predicate lives in lib/invicta/studio-door.ts): the
  // full connected-workspace intake form only for a customer who has
  // connected both of their accounts; the plain door — the goal box
  // in plain words, no repo-lane machinery — for everyone else,
  // including trial customers and the not-yet-loaded state.
  const plainDoor = invictaStudioDoor(account?.workspace ?? null) === 'plain';
  const [goal, setGoal] = useState(initialGoal ?? '');
  const [candidateEnabled,setCandidateEnabled]=useState(false);
  const [candidatePath,setCandidatePath]=useState('');
  const [candidateBaseSha,setCandidateBaseSha]=useState('');
  const inspectionRequest = useRef<{ goal: string; id: string } | null>(null);
  // Voice controls register their speak/narrate API here when mounted;
  // submit outcomes and live-view milestones are spoken through it.
  const voiceApiRef = useRef<InvictaVoiceApi | null>(null);
  const handleVoiceReady = useCallback((api: InvictaVoiceApi) => {
    voiceApiRef.current = api;
  }, []);
  const handleVoiceProgress = useCallback((snapshot: VoiceProgressSnapshot) => {
    voiceApiRef.current?.narrateProgress(snapshot);
  }, []);
  const workspaceInspection = goal.trim().toLowerCase() === 'verify my workspace (read only)';
  const [jobKind, setJobKind] = useState<'studio' | 'browser'>('studio');
  const [targetContext, setTargetContext] = useState('');
  // Browser tier: 'browse' looks only; 'work' does the work — sign
  // in with a vault login, fill in and submit forms. The vault
  // picker lists the customer's own login items (metadata only —
  // the secrets themselves never come to this page).
  const [browserTier, setBrowserTier] = useState<'browse' | 'work'>('browse');
  const [vaultLogins, setVaultLogins] = useState<
    Array<{ id: string; label: string; usernameHint: string | null }>
  >([]);
  const [vaultItemId, setVaultItemId] = useState('');

  useEffect(() => {
    if (jobKind !== 'browser' || browserTier !== 'work') return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/apps/invicta/vault', { cache: 'no-store' });
        if (!res.ok) return;
        const data = (await res.json()) as {
          items?: Array<{ id: string; label: string; kind: string; usernameHint: string | null }>;
        };
        if (!cancelled) {
          setVaultLogins(
            (data.items ?? [])
              .filter((item) => item.kind === 'login')
              .map((item) => ({ id: item.id, label: item.label, usernameHint: item.usernameHint })),
          );
        }
      } catch {
        // The picker simply stays empty; the server enforces the
        // vault rules on submission either way.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [jobKind, browserTier]);
  // Model / intensity / environment selection. Initialized from the
  // customer's saved preferences when the account loads (until then,
  // and until the customer touches the picker, the catalog defaults
  // show — the server resolves the same defaults either way).
  const [modelId, setModelId] = useState<InvictaModelId>('elevate');
  const [intensity, setIntensity] = useState<InvictaIntensity>('standard');
  const [environmentId, setEnvironmentId] = useState<InvictaEnvironmentId>('auto');
  const pickerTouchedRef = useRef(false);
  const [sessions, setSessions] = useState<{ active: number; limit: number | null } | null>(null);
  // Personalization form (defaults + favorites), saved through
  // PUT /api/apps/invicta/preferences.
  const [prefFavorites, setPrefFavorites] = useState<InvictaModelId[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitErrorTarget, setSubmitErrorTarget] = useState<{ href: string; label: string }>({
    href: '/store/apps/invicta',
    label: 'View plans and credits',
  });
  const [submitNotice, setSubmitNotice] = useState<string | null>(null);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [detail, setDetail] = useState<JobDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  // The run the held detail belongs to. The detail effect re-runs
  // on every jobs poll (its deps include the jobs list), and a
  // background refresh must never flip the detail subtree into its
  // loading state: that subtree holds stateful presenters — the
  // replay view above all — and unmounting it on every poll
  // restarted the demonstration from the first stage forever, so
  // the customer's page never assembled on screen (Dec 28, 2026
  // walk). Only a genuinely new selection is a loading state.
  const detailRunIdRef = useRef<string | null>(null);
  const [review, setReview] = useState<{ decision: 'approved' | 'rejected'; at: string } | null>(null);
  const [reviewBusy, setReviewBusy] = useState(false);
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [connectingProvider, setConnectingProvider] = useState<string | null>(null);
  const [connectError, setConnectError] = useState<string | null>(null);
  const [connectionNotice, setConnectionNotice] = useState<string | null>(null);
  // Take-away upgrade prompt (owner ruling, Dec 28, 2026): shown the
  // moment a take-away attempt is refused by the gate, and
  // proactively once the account has a completed deliverable. It
  // never blocks work — only the take-away itself stays gated.
  const [takeAwayAttempt, setTakeAwayAttempt] = useState(false);
  const [takeAwayPromptDismissed, setTakeAwayPromptDismissed] = useState(false);
  // Zero-work-credit buy prompt + weekly replenish alert (owner
  // rulings, Dec 28, 2026): dismissals are presentation-only, like
  // the take-away prompt's — neither ever blocks work.
  const [workCreditPromptDismissed, setWorkCreditPromptDismissed] = useState(false);
  const [creditAlertDismissedId, setCreditAlertDismissedId] = useState<string | null>(null);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const connected = params.get('connected');
    const connectionError = params.get('connection_error');
    if (connected) {
      const name = connected === 'github' ? 'GitHub' : connected === 'supabase' ? 'Supabase' : connected;
      setConnectionNotice(`${name} connected.`);
    } else if (connectionError === 'TAKEAWAY_REQUIRES_PRO_OR_BUSINESS') {
      // The take-away gate refused the completion — answer with the
      // upgrade prompt, not a failure message.
      setTakeAwayAttempt(true);
    } else if (connectionError) {
      setConnectError(`Connection failed (${connectionError}). Please try connecting again.`);
    }
  }, []);

  async function connectProvider(provider: string) {
    if (connectingProvider) return;
    setConnectingProvider(provider);
    setConnectError(null);
    try {
      const res = await fetch(`/api/apps/invicta/connections/${provider}/start`, { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || typeof data?.authorizeUrl !== 'string') {
        if (data?.error === 'TAKEAWAY_REQUIRES_PRO_OR_BUSINESS') {
          // A take-away attempt on a plan without take-away: the gate
          // answers with the upgrade call to action, not a dead end.
          setTakeAwayAttempt(true);
          return;
        }
        setConnectError(
          typeof data?.error === 'string'
            ? `Connection could not be started (${data.error}). Please try again.`
            : 'Connection could not be started. Please try again.',
        );
        return;
      }
      window.location.href = data.authorizeUrl;
    } catch {
      setConnectError('Connection could not be started. Check your connection and try again.');
    } finally {
      setConnectingProvider(null);
    }
  }

  const applyPreferences = useCallback((prefs: PreferencesState) => {
    if (!prefs) return;
    // Editing defaults lives in Settings now; here they only seed the
    // composer picker (favorites first) until the customer touches it.
    setPrefFavorites(prefs.favoriteModels ?? []);
    if (!pickerTouchedRef.current) {
      setModelId(prefs.defaultModel);
      setIntensity(prefs.defaultIntensity);
      setEnvironmentId(prefs.defaultEnvironment);
    }
  }, []);

  const loadJobs = useCallback(async () => {
    try {
      const res = await fetch('/api/apps/invicta/jobs', { cache: 'no-store' });
      if (!res.ok) throw new Error('jobs');
      const data = (await res.json()) as JobsResponse;
      setJobs(data.jobs);
      setCandidateEnabled(data.candidateEnabled===true);
      setCreditBalance(data.creditBalance);
      setSessions(data.sessions ?? null);
      if (data.preferences) applyPreferences(data.preferences);
      setLoadError(null);
    } catch {
      setLoadError('Your jobs could not be refreshed. Retrying automatically.');
    }
  }, [applyPreferences]);

  const loadAccount = useCallback(async () => {
    try {
      const res = await fetch('/api/apps/invicta/account', { cache: 'no-store' });
      if (!res.ok) return;
      const data = (await res.json()) as AccountResponse;
      setAccount(data);
      if (typeof data.creditBalance === 'number') setCreditBalance(data.creditBalance);
      if (data.preferences) applyPreferences(data.preferences);
    } catch {
      // Account panel is supplementary; the jobs feed carries its own error state.
    }
  }, [applyPreferences]);

  useEffect(() => {
    if (!access.allowed) return;
    void loadJobs();
    void loadAccount();
    pollRef.current = setInterval(() => {
      void loadJobs();
    }, POLL_INTERVAL_MS);
    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
    };
  }, [access.allowed, loadJobs, loadAccount]);

  useEffect(() => {
    if (!selectedRunId) {
      detailRunIdRef.current = null;
      setDetail(null);
      return;
    }
    let cancelled = false;
    // Loading state only when the held detail is not already this
    // run's — a background refresh (this effect re-runs whenever
    // the jobs list polls in) keeps the current detail on screen
    // and swaps in the fresh copy when it arrives, so nothing in
    // the detail subtree unmounts mid-run.
    if (detailRunIdRef.current !== selectedRunId) setDetailLoading(true);
    (async () => {
      try {
        const res = await fetch(`/api/apps/invicta/jobs/${selectedRunId}`, { cache: 'no-store' });
        if (!res.ok) throw new Error('detail');
        const data = (await res.json()) as JobDetail;
        if (!cancelled) {
          detailRunIdRef.current = data.run.id;
          setDetail(data);
          const proof=data.run.result as {source?:string;commit?:string}|null;
          if(data.run.status==='completed'&&proof?.source==='customer_provider_readback'&&/^[a-f0-9]{40}$/.test(proof.commit??'')){
            setCandidateBaseSha(previous=>previous||proof.commit!);
          }
        }
      } catch {
        // A failed background refresh keeps the last good detail;
        // only a failed FIRST load (nothing held for this run)
        // clears to the could-not-load state.
        if (!cancelled && detailRunIdRef.current !== selectedRunId) {
          detailRunIdRef.current = null;
          setDetail(null);
        }
      } finally {
        if (!cancelled) setDetailLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [selectedRunId, jobs]);

  // The customer's own review of a completed job (approve / reject),
  // recorded on the run's event ledger by the review route — the same
  // ledger the Play surface writes, latest decision wins.
  useEffect(() => {
    setReview(null);
    setReviewError(null);
    if (!detail || detail.run.status !== 'completed') return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/apps/invicta/jobs/${detail.run.id}/review`, { cache: 'no-store' });
        if (!res.ok) return;
        const data = (await res.json()) as {
          review: { decision: 'approved' | 'rejected'; at: string } | null;
        };
        if (!cancelled) setReview(data.review);
      } catch {
        // A failed review read leaves the decision buttons usable;
        // recording a decision re-reads the ledger state.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [detail]);

  async function submitReview(decision: 'approved' | 'rejected') {
    if (!detail || reviewBusy) return;
    setReviewBusy(true);
    setReviewError(null);
    try {
      const res = await fetch(`/api/apps/invicta/jobs/${detail.run.id}/review`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setReviewError(
          typeof data?.error === 'string' ? data.error : 'Your review could not be recorded.',
        );
        return;
      }
      setReview(
        data.review ?? { decision, at: new Date().toISOString() },
      );
    } catch {
      setReviewError('Your review could not be recorded. Check your connection and try again.');
    } finally {
      setReviewBusy(false);
    }
  }

  // Deep link from Recents / Library / search: #job-<id> or the
  // 'invicta:open-job' event opens that run's ledger in place.
  useEffect(() => {
    const openFromHash = () => {
      const match = window.location.hash.match(/^#job-([0-9a-fA-F-]{36})$/);
      if (match) setSelectedRunId(match[1]);
    };
    const openFromEvent = (event: Event) => {
      const id = (event as CustomEvent<string>).detail;
      if (typeof id === 'string' && id) setSelectedRunId(id);
    };
    openFromHash();
    window.addEventListener('invicta:open-job', openFromEvent);
    return () => window.removeEventListener('invicta:open-job', openFromEvent);
  }, []);

  async function submitJob(event?: React.FormEvent) {
    event?.preventDefault();
    const trimmed = goal.trim();
    if (!trimmed || submitting) return;
    if (jobKind === 'browser' && !targetContext.trim()) {
      setSubmitError('Name the target site or account the Browser runs against.');
      voiceApiRef.current?.speak('Name the target site or account the Browser runs against.');
      // The plain door has no workspace section in the customer's
      // world to point at — send them back to the job box instead.
      setSubmitErrorTarget(
        plainDoor
          ? { href: '#direct-a-job', label: 'Back to your job' }
          : { href: '#workspace', label: 'Review your workspace' },
      );
      return;
    }
    setSubmitting(true);
    setSubmitError(null);
    setSubmitNotice(null);
    try {
      const candidate = candidateEnabled && !workspaceInspection && jobKind==='studio' && !!candidatePath.trim();
      const requestFingerprint=JSON.stringify({goal:trimmed,kind:jobKind,model:modelId,intensity,environment:candidate?'auto':environmentId,
        candidatePath:candidate?candidatePath.trim():null,candidateBaseSha:candidate?candidateBaseSha.trim():null,
        tier:jobKind==='browser'?browserTier:null,vaultItemId:jobKind==='browser'&&browserTier==='work'&&vaultItemId?vaultItemId:null});
      if (!inspectionRequest.current || inspectionRequest.current.goal !== requestFingerprint) {
        inspectionRequest.current = { goal: requestFingerprint, id: crypto.randomUUID() };
      }
      const jobPayload = {
        goal: trimmed,
        kind: jobKind,
        model: modelId,
        intensity,
        environment: candidate?'auto':environmentId,
        ...(candidate?{candidatePath:candidatePath.trim(),candidateBaseSha:candidateBaseSha.trim()}:{}),
        ...(jobKind === 'browser' ? {
          targetContext: targetContext.trim(),
          tier: browserTier,
          ...(browserTier === 'work' && vaultItemId ? { vaultItemId } : {}),
        } : {}),
      };
      const sendJob = (confirmed: boolean) => fetch('/api/apps/invicta/jobs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': inspectionRequest.current!.id },
        body: JSON.stringify({ ...jobPayload, ...(confirmed ? { confirmed: true } : {}) }),
      });
      let res = await sendJob(false);
      let data = await res.json().catch(() => ({}));
      if (res.status === 409 && data?.error === 'PERMISSION_CONFIRMATION_REQUIRED') {
        const question = typeof data?.message === 'string'
          ? data.message
          : 'Your permissions ask you to confirm this kind of job first. Confirm to run it.';
        if (!window.confirm(question)) {
          setSubmitError('Job not started — confirmation was declined. You can change this rule in Settings, under Permissions.');
          return;
        }
        res = await sendJob(true);
        data = await res.json().catch(() => ({}));
      }
      if (!res.ok) {
        const errorText =
          typeof data?.error === 'string' ? data.error : 'The job could not be started.';
        if (data?.code === 'WORKSPACE_CONNECTION_NEEDED') {
          // Not a refusal: the job is parked as a waiting job. Show
          // the point-of-need ask as a notice, keep the job in the
          // list below, and speak the same words the screen shows.
          setSubmitError('');
          setSubmitNotice(errorText);
          voiceApiRef.current?.speak(errorText);
          setGoal('');
          inspectionRequest.current = null;
          if (jobKind === 'browser') setTargetContext('');
          await loadJobs();
          await loadAccount();
          return;
        }
        setSubmitError(errorText);
        // A refusal is spoken in the same named words the screen shows.
        voiceApiRef.current?.speak(errorText);
        if (data?.code === 'CUSTOMER_EXECUTOR_UNAVAILABLE') {
          setSubmitErrorTarget(
            plainDoor
              ? { href: '/store/apps/invicta', label: 'View plans and credits' }
              : { href: '#workspace', label: 'Verify my workspace (free)' },
          );
        } else if (data?.code === 'INSUFFICIENT_CREDITS') {
          // Two purses (owner ruling, Dec 28, 2026): the refusal
          // names the purse that is actually exhausted and the buy
          // call to action follows it — a Browser attempt on an
          // empty work purse offers work credits; a Studio attempt
          // on an empty regular purse offers regular credit packs.
          // Defaulting every refusal to work credits sent
          // regular-purse customers to the wrong shelf (trial-wall
          // defect, Dec 28, 2026).
          setSubmitErrorTarget(
            invictaInsufficientCreditsCta({
              purse: typeof data?.purse === 'string' ? data.purse : null,
              upgradeUrl: typeof data?.upgradeUrl === 'string' ? data.upgradeUrl : null,
            }),
          );
        } else {
          setSubmitErrorTarget({ href: '/store/apps/invicta', label: 'View plans and credits' });
        }
        return;
      }
      setGoal('');
      inspectionRequest.current = null;
      if (jobKind === 'browser') setTargetContext('');
      const noticeText = plainDoor
        ? jobKind === 'browser'
          ? 'Your Browser job is running — watch its progress below.'
          : 'Your job is running — watch it build below.'
        : workspaceInspection ? 'Workspace verification recorded. Watch its readback evidence below. No model or credits were used.' : candidate ? data?.plan?.status==='failed' ? 'Candidate did not stage; reserved credits were returned.' : data?.plan?.status==='done' ? 'Source candidate staged; tests and deployment are not verified.' : 'Bounded source candidate admitted; credits reserved. Tests and deployment are not verified.' : jobKind === 'browser' ? 'Your Browser job is running — watch its progress below.' : 'Your job is running — watch it build below.';
      setSubmitNotice(noticeText);
      voiceApiRef.current?.speak(noticeText);
      if (typeof data?.runId === 'string') setSelectedRunId(data.runId);
      await loadJobs();
      await loadAccount();
    } catch {
      setSubmitError('The job could not be started. Check your connection and try again.');
      voiceApiRef.current?.speak('The job could not be started. Check your connection and try again.');
    } finally {
      setSubmitting(false);
    }
  }

  if (!access.allowed) {
    const copy = gatedCopy(access.reason);
    const upgradeUrl = access.upgradeUrl || '/store/apps/invicta';
    return (
      <main className="mx-auto flex min-h-screen w-full max-w-2xl flex-col px-4 py-10">
        <div className="flex items-center gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3">
          <Image
            src="/images/invicta/invicta-logo-full.jpg"
            alt="Invicta — the golden phoenix"
            width={1024}
            height={1024}
            className="h-11 w-11 shrink-0 rounded-xl object-cover ring-1 ring-amber-500/40"
          />
          <div className="min-w-0">
            <p className="text-sm font-black uppercase tracking-[0.2em] text-amber-700">Invicta</p>
            <p className="text-xs font-semibold uppercase tracking-widest text-neutral-500">Studio</p>
          </div>
        </div>
        <h1 className="mt-6 text-3xl font-bold text-neutral-900">{copy.title}</h1>
        <p className="mt-3 text-base leading-relaxed text-neutral-600">{copy.body}</p>
        {access.reason === 'trial_expired' ? (
          <div className="mt-8 flex flex-col gap-3 sm:flex-row">
            <Link
              href="/store/apps/invicta#credits"
              className="inline-flex items-center justify-center rounded-lg bg-neutral-900 px-5 py-3 text-sm font-semibold text-white"
            >
              Add credits to keep going
            </Link>
            <Link
              href={upgradeUrl}
              className="inline-flex items-center justify-center rounded-lg border border-neutral-300 px-5 py-3 text-sm font-semibold text-neutral-900"
            >
              Upgrade to a full plan
            </Link>
          </div>
        ) : (
          <div className="mt-8 flex flex-col gap-3 sm:flex-row">
            <Link
              href={upgradeUrl}
              className="inline-flex items-center justify-center rounded-lg bg-neutral-900 px-5 py-3 text-sm font-semibold text-white"
            >
              See Invicta plans
            </Link>
            <Link
              href="/apps/invicta"
              className="inline-flex items-center justify-center rounded-lg border border-neutral-300 px-5 py-3 text-sm font-semibold text-neutral-900"
            >
              Start free trial / learn more
            </Link>
          </div>
        )}
        <p className="mt-8 text-sm text-neutral-500">
          Signed in as {userEmail}. Billing is managed under{' '}
          <Link href="/store/account/billing" className="font-medium text-neutral-900 underline">
            Store billing
          </Link>
          .
        </p>
      </main>
    );
  }

  const isTrial = (subscription?.status || access.status) === 'trial';
  const trialDays = isTrial ? daysUntil(subscription?.trialEndsAt ?? null) : null;
  // A parked waiting job is not a running session: it sits free of
  // charge until the customer connects the workspace it needs.
  const hasActiveJobs = jobs.some((job) => !TERMINAL_JOB_STATUSES.has(job.status) && !job.waiting);
  const workspace = account?.workspace ?? null;
  const workspaceReady = workspace?.ready === true;
  // Until the account fetch lands we do not know the workspace state;
  // the server enforces the same gate on POST /jobs either way.
  const workspaceKnown = account !== null;
  const grade = account?.grade ?? null;
  const gradePlanName = grade ? (INVICTA_GRADES[grade.planSlug]?.planName ?? null) : null;
  const gradeMeterPercent =
    grade && grade.ceiling > 0 ? Math.min(100, Math.round((grade.consumedThisPeriod / grade.ceiling) * 100)) : 0;
  // The proactive prompt: the account can work but cannot take work
  // out, and it has a completed deliverable — the build matters now.
  // Mirrors shouldPromptTakeAwayUpgrade in lib/invicta/take-away.ts
  // (server-only; the predicate is inlined here for the client).
  const completedDeliverables = jobs.filter((job) => job.status === 'completed').length;
  const showTakeAwayPrompt =
    !takeAwayPromptDismissed &&
    account?.takeAway != null &&
    !account.takeAway.allowed &&
    (takeAwayAttempt || (access.allowed && completedDeliverables >= 1));
  // The zero-work-credit buy prompt (owner ruling, Dec 28, 2026):
  // the work purse is empty for a customer who has used the Browser —
  // their work credits ran out. Mirrors shouldPromptBuyWorkCredits in
  // lib/invicta/replenish.ts (server-only; the predicate is inlined
  // here for the client). It never blocks work: the chatbot and
  // Studio jobs run on the regular purse either way.
  const hasUsedBrowser = jobs.some((job) => job.kind === 'browser');
  const showWorkCreditPrompt =
    !workCreditPromptDismissed && account?.workCreditBalance === 0 && hasUsedBrowser;
  // The latest weekly-replenish alert, shown until dismissed.
  const latestCreditAlert = account?.creditAlerts?.[0] ?? null;
  const showCreditAlert =
    latestCreditAlert !== null &&
    latestCreditAlert.kind === 'weekly_replenish' &&
    creditAlertDismissedId !== latestCreditAlert.id;

  return (
    <div className="flex flex-col">
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-1">
        <div>
          <h2 className="text-xl font-bold text-neutral-900">Jobs</h2>
          <p className="mt-0.5 text-sm text-neutral-600">
            {plainDoor
              ? 'Tell Invicta what to build below — every job you start, and everything it makes, shows up right here.'
              : 'Direct a job below — the crew plans it, runs it, and keeps the full ledger here.'}
          </p>
        </div>
        {isTrial && trialDays !== null && (
          <p className="text-sm font-medium text-amber-800">
            Trial — {trialDays} day{trialDays === 1 ? '' : 's'} remaining
          </p>
        )}
        {creditBalance !== null && (
          <p className="text-xs text-neutral-500">
            {creditBalance} credit{creditBalance === 1 ? '' : 's'} left{plainDoor ? '' : ' · longer jobs cost more'}
            {subscription?.currentPeriodEnd ? ` · monthly plan credits land ${formatDate(subscription.currentPeriodEnd)}` : ''}
            {account?.workCreditBalance != null
              ? ` · ${account.workCreditBalance} work credit${account.workCreditBalance === 1 ? '' : 's'} for the Browser`
              : ''}
            {account?.replenish?.nextReplenishAt
              ? ` · weekly replenish ${formatDate(account.replenish.nextReplenishAt)}`
              : ''}
          </p>
        )}
      </div>
      {showTakeAwayPrompt && (
        <div className="mt-4 rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900" role="status">
          <span className="font-semibold">Want to take your work with you?</span>{' '}
          On your current plan your work lives in Invicta. Upgrade to Pro or Business to connect your own GitHub and
          Supabase and take everything you build with you — your work stays right here, ready to go with you.{' '}
          <a
            className="font-semibold underline"
            href={account?.takeAway?.upgradeUrl ?? account?.planUrl ?? '/store/apps/invicta'}
          >
            Upgrade to Pro or Business
          </a>{' '}
          <button type="button" className="underline" onClick={() => setTakeAwayPromptDismissed(true)}>
            Not now
          </button>
        </div>
      )}
      {showWorkCreditPrompt && (
        <div className="mt-4 rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900" role="status">
          <span className="font-semibold">Your Browser work credits are used up.</span>{' '}
          The Browser runs on its own work credits. Buy more work credits to keep using the Browser — your regular
          credits and the chatbot are not affected.{' '}
          <a className="font-semibold underline" href={INVICTA_WORK_CREDITS_BUY_CTA.url}>
            {INVICTA_WORK_CREDITS_BUY_CTA.label}
          </a>{' '}
          <button type="button" className="underline" onClick={() => setWorkCreditPromptDismissed(true)}>
            Not now
          </button>
        </div>
      )}
      {showCreditAlert && latestCreditAlert && (
        <div className="mt-4 rounded-2xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm text-emerald-900" role="status">
          {latestCreditAlert.message}{' '}
          <button type="button" className="underline" onClick={() => setCreditAlertDismissedId(latestCreditAlert.id)}>
            Dismiss
          </button>
        </div>
      )}
      {jobs.some((job) => !TERMINAL_JOB_STATUSES.has(job.status) && !job.waiting) && (
        <section className="mt-4 rounded-2xl border border-neutral-200 p-4 sm:p-5" aria-label="Running sessions">
          <h2 className="text-sm font-semibold text-neutral-900">Running sessions</h2>
          <ul className="mt-2 space-y-2">
            {jobs
              .filter((job) => !TERMINAL_JOB_STATUSES.has(job.status) && !job.waiting)
              .map((job) => (
                <li key={job.id} className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-neutral-700">
                  <span className="font-medium text-neutral-900">{job.goal}</span>
                  {!plainDoor && (
                    <span className="rounded-full bg-neutral-100 px-2 py-0.5 text-xs font-medium text-neutral-700">
                      {environmentName(job.environment) ?? 'Auto-detect'}
                    </span>
                  )}
                  {!plainDoor && (
                    <span className="rounded-full bg-neutral-100 px-2 py-0.5 text-xs font-medium text-neutral-700">
                      {job.model == null && job.goal === 'Verify my workspace (read only)' ? 'Read-only · no model' : modelName(job.model) ?? 'Platform default model'}
                      {job.intensity ? ` · ${job.intensity}` : ''}
                    </span>
                  )}
                  <span className="text-xs text-neutral-500">{job.status}</span>
                </li>
              ))}
          </ul>
          <p className="mt-2 text-xs text-neutral-500">
            {plainDoor
              ? 'Jobs can run side by side — your plan sets how many at once.'
              : 'Sessions can run different environments and models side by side — your plan\u2019s parallel-session limit governs how many at once.'}
          </p>
        </section>
      )}

      <section id="direct-a-job" className="mt-6 scroll-mt-20 rounded-2xl border border-neutral-200 p-4 sm:p-5">
        {plainDoor ? (
          <>
            <h2 className="text-lg font-semibold text-neutral-900">Tell Invicta what to build</h2>
            <p className="mt-1 text-sm text-neutral-600">
              Say it in your own words — a page, a site, a fix. Invicta plans it, builds it, and shows it to you
              right here as it comes together. You watch every step; you never have to guess what it is doing.
            </p>
          </>
        ) : (
          <>
            <h2 className="text-lg font-semibold text-neutral-900">Direct a job</h2>
            <p className="mt-1 text-sm text-neutral-600">
              Describe the outcome. Invicta plans the work and keeps a full step-and-event ledger you can inspect. If a job
              needs your workspace, it asks for the connection at that point and waits, free of charge, until you connect.
            </p>
          </>
        )}
        <form onSubmit={submitJob} className="mt-3">
          <fieldset className="mb-3">
            <legend className="text-sm font-medium text-neutral-900">{plainDoor ? 'What kind of job is it?' : 'Job type'}</legend>
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              <label className={`flex cursor-pointer flex-col rounded-lg border px-3 py-2 ${jobKind === 'studio' ? 'border-neutral-900 bg-neutral-50' : 'border-neutral-300'}`}>
                <span className="flex items-center gap-2 text-sm font-semibold text-neutral-900">
                  <input
                    type="radio"
                    name="invicta-job-kind"
                    value="studio"
                    checked={jobKind === 'studio'}
                    onChange={() => setJobKind('studio')}
                  />
                  {plainDoor ? 'Build something' : 'Studio build / repair'}
                </span>
                <span className="mt-1 text-xs text-neutral-600">
                  {plainDoor
                    ? `A page, a site, or a fix — built here in Invicta, where you watch it come together as it works. ${STUDIO_JOB_COST} credits a job.`
                    : `Code work in your workspace — ${STUDIO_JOB_COST} credits on the standard profile; model & intensity below adjust it.`}
                </span>
              </label>
              <label className={`flex flex-col rounded-lg border px-3 py-2 ${jobKind === 'browser' ? 'border-neutral-900 bg-neutral-50' : 'border-neutral-300'} ${typeof BROWSER_JOB_COST !== 'number' ? 'opacity-60' : 'cursor-pointer'}`}>
                <span className="flex items-center gap-2 text-sm font-semibold text-neutral-900">
                  <input
                    type="radio"
                    name="invicta-job-kind"
                    value="browser"
                    checked={jobKind === 'browser'}
                    disabled={typeof BROWSER_JOB_COST !== 'number'}
                    onChange={() => setJobKind('browser')}
                  />
                  The Browser
                </span>
                <span className="mt-1 text-xs text-neutral-600">
                  {plainDoor
                    ? typeof BROWSER_JOB_COST === 'number'
                      ? `Invicta goes out on the web and does a task for you — ${BROWSER_JOB_COST} work credits a job. Work credits are the Browser's own supply, kept separate from your regular credits.`
                      : 'The Browser is being enabled — available here shortly.'
                    : typeof BROWSER_JOB_COST === 'number'
                      ? `The Browser goes outside the app and works for you — ${BROWSER_JOB_COST} work credits on the standard profile; model & intensity below adjust it. Work credits are the Browser's own purse.`
                      : 'The Browser is being enabled — available here shortly.'}
                </span>
              </label>
            </div>
          </fieldset>
          {!plainDoor && (<>
          <div className="mb-3 grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="invicta-model" className="text-sm font-medium text-neutral-900">
                Model
              </label>
              <select
                id="invicta-model"
                value={modelId}
                onChange={(event) => {
                  pickerTouchedRef.current = true;
                  setModelId(event.target.value as InvictaModelId);
                }}
                                className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm text-neutral-900 focus:border-neutral-900 focus:outline-none disabled:bg-neutral-100"
              >
                {[
                  ...INVICTA_MODELS.filter((model) => prefFavorites.includes(model.id)),
                  ...INVICTA_MODELS.filter((model) => !prefFavorites.includes(model.id)),
                ].map((model) => (
                  <option key={model.id} value={model.id}>
                    {prefFavorites.includes(model.id) ? '★ ' : ''}
                    {model.name}
                  </option>
                ))}
              </select>
              <p className="mt-1 text-xs text-neutral-500">
                {INVICTA_MODELS.find((model) => model.id === modelId)?.blurb}
              </p>
            </div>
            <div>
              <label htmlFor="invicta-environment" className="text-sm font-medium text-neutral-900">
                Environment
              </label>
              <select
                id="invicta-environment"
                value={environmentId}
                onChange={(event) => {
                  pickerTouchedRef.current = true;
                  setEnvironmentId(event.target.value as InvictaEnvironmentId);
                }}
                                className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm text-neutral-900 focus:border-neutral-900 focus:outline-none disabled:bg-neutral-100"
              >
                {INVICTA_ENVIRONMENTS.map((env) => (
                  <option key={env.id} value={env.id}>
                    {env.name}
                  </option>
                ))}
              </select>
              <p className="mt-1 text-xs text-neutral-500">
                {INVICTA_ENVIRONMENTS.find((env) => env.id === environmentId)?.blurb}
              </p>
            </div>
          </div>
          <fieldset className="mb-3">
            <legend className="text-sm font-medium text-neutral-900">Intensity</legend>
            <div className="mt-2 grid gap-2 sm:grid-cols-3">
              {INVICTA_INTENSITIES.map((level) => (
                <label
                  key={level.id}
                  className={`flex cursor-pointer flex-col rounded-lg border px-3 py-2 ${intensity === level.id ? 'border-neutral-900 bg-neutral-50' : 'border-neutral-300'}`}
                >
                  <span className="flex items-center gap-2 text-sm font-semibold text-neutral-900">
                    <input
                      type="radio"
                      name="invicta-intensity"
                      value={level.id}
                      checked={intensity === level.id}
                      onChange={() => {
                        pickerTouchedRef.current = true;
                        setIntensity(level.id);
                      }}
                    />
                    {level.name}
                  </span>
                  <span className="mt-1 text-xs text-neutral-600">
                    {level.blurb} — {invictaCreditRate(modelId, level.id, jobKind)} credits this job
                  </span>
                </label>
              ))}
            </div>
            <p className="mt-2 text-xs text-neutral-500">
              {INVICTA_INTENSITIES.find((level) => level.id === intensity)?.blurb}
            </p>
          </fieldset>
          <button type="button" onClick={() => { setJobKind('studio'); setGoal('Verify my workspace (read only)'); setCandidatePath(''); }}
            className="mb-3 rounded-lg border border-neutral-300 px-3 py-2 text-sm font-semibold" disabled={submitting}>
            Verify my workspace (free, read-only)
          </button>
          <p className="mb-3 text-sm text-neutral-600">The workspace check is free and read-only — one option on this form, not the only one. Studio and browser jobs run from this same form: with your workspace ready, a studio job runs in your own repository and project; otherwise it runs in the Invicta-provided workspace, at the rates shown on the form.</p>
          {candidateEnabled && jobKind==='studio' && !workspaceInspection && (
            <div className="mb-3 rounded-lg border border-neutral-200 p-3 text-sm">
              <p className="font-semibold">Limited owned-source candidate (staging only)</p>
              <p className="mb-2">One existing source file on a customer-owned branch; no shell, automatic CI, main changes or deployment. Use the verified base SHA from your free workspace check.</p>
              <label htmlFor="candidate-path">Existing source file path</label>
              <input id="candidate-path" value={candidatePath} onChange={event=>setCandidatePath(event.target.value)} placeholder="src/example.ts"
                className="w-full rounded border px-2 py-1" />
              <label htmlFor="candidate-base">Verified base commit SHA</label>
              <input id="candidate-base" value={candidateBaseSha} onChange={event=>setCandidateBaseSha(event.target.value)} placeholder="40-character Git commit SHA"
                className="w-full rounded border px-2 py-1" />
            </div>
          )}
          </>)}
          <label htmlFor="invicta-goal" className="sr-only">
            {plainDoor
              ? jobKind === 'browser'
                ? 'What should the Browser do?'
                : 'Tell Invicta what to build'
              : jobKind === 'browser'
                ? 'Browser task'
                : 'Job goal'}
          </label>
          <textarea
            id="invicta-goal"
            value={goal}
            onChange={(event) => setGoal(event.target.value)}
            rows={4}
            maxLength={4000}
                        placeholder={
              jobKind === 'browser'
                ? 'e.g. Log in to my supplier portal, download last month\u2019s invoices, and list anything overdue.'
                : 'e.g. Build a landing page for my spring promotion and wire the signup form to my mailing list.'
            }
            className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-base text-neutral-900 focus:border-neutral-900 focus:outline-none disabled:bg-neutral-100"
          />
          {initialGoal && goal === initialGoal && (
            <p className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-900" role="status">
              {plainDoor
                ? 'Your simulation job came with you — it is loaded above. Press Start when you are ready and it runs for real.'
                : 'Your simulation job came with you — it is loaded above. Press Run when you are ready and it runs for real, in your workspace.'}
            </p>
          )}
          {jobKind === 'browser' && (
            <div className="mt-3">
              <label htmlFor="invicta-target-context" className="text-sm font-medium text-neutral-900">
                Target site / account
              </label>
              <input
                id="invicta-target-context"
                type="text"
                value={targetContext}
                onChange={(event) => setTargetContext(event.target.value)}
                maxLength={1000}
                                placeholder="e.g. supplier.example.com — my connected supplier account"
                className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 text-base text-neutral-900 focus:border-neutral-900 focus:outline-none disabled:bg-neutral-100"
              />
              <p className="mt-1 text-xs text-neutral-500">
                {plainDoor
                  ? 'The Browser\u2019s progress and results show up below, like any other job.'
                  : 'The Browser\u2019s progress and results land in the run ledger below, like any other job.'}
              </p>
            </div>
          )}
          {jobKind === 'browser' && (
            <fieldset className="mt-3">
              <legend className="text-sm font-medium text-neutral-900">What may the Browser do?</legend>
              <div className="mt-2 grid gap-2 sm:grid-cols-2">
                <label className={`flex cursor-pointer flex-col rounded-lg border px-3 py-2 ${browserTier === 'browse' ? 'border-neutral-900 bg-neutral-50' : 'border-neutral-300'}`}>
                  <span className="flex items-center gap-2 text-sm font-semibold text-neutral-900">
                    <input
                      type="radio"
                      name="invicta-browser-tier"
                      value="browse"
                      checked={browserTier === 'browse'}
                      onChange={() => setBrowserTier('browse')}
                    />
                    Look only
                  </span>
                  <span className="mt-1 text-xs text-neutral-600">
                    Reads pages and reports back. Never signs in, submits, or changes anything.
                  </span>
                </label>
                <label className={`flex cursor-pointer flex-col rounded-lg border px-3 py-2 ${browserTier === 'work' ? 'border-neutral-900 bg-neutral-50' : 'border-neutral-300'}`}>
                  <span className="flex items-center gap-2 text-sm font-semibold text-neutral-900">
                    <input
                      type="radio"
                      name="invicta-browser-tier"
                      value="work"
                      checked={browserTier === 'work'}
                      onChange={() => setBrowserTier('work')}
                    />
                    Do the work
                  </span>
                  <span className="mt-1 text-xs text-neutral-600">
                    Signs in with your vault login, fills in forms, and submits them to finish the task.
                    A purchase or payment step always stops for your own confirmation of that step.
                  </span>
                </label>
              </div>
              {browserTier === 'work' && (
                <div className="mt-3">
                  <label htmlFor="invicta-vault-login" className="text-sm font-medium text-neutral-900">
                    Sign in with (optional)
                  </label>
                  <select
                    id="invicta-vault-login"
                    value={vaultItemId}
                    onChange={(event) => setVaultItemId(event.target.value)}
                    className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm text-neutral-900 focus:border-neutral-900 focus:outline-none"
                  >
                    <option value="">No sign-in — work without logging in</option>
                    {vaultLogins.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.label}
                        {item.usernameHint ? ` · ${item.usernameHint}` : ''}
                      </option>
                    ))}
                  </select>
                  <p className="mt-1 text-xs text-neutral-500">
                    {vaultLogins.length === 0
                      ? 'You have no logins in your vault yet — add one in Settings, under Vault, and it can be picked here. The login itself never leaves your vault except to sign this job in.'
                      : 'The login goes straight from your vault to the sign-in page when the job needs it. It is never shown to the planner or written into the job record.'}
                  </p>
                </div>
              )}
            </fieldset>
          )}
          <InvictaVoiceControls
            goal={goal}
            onGoalChange={setGoal}
            onConfirmSubmit={() => {
              void submitJob();
            }}
                        onReady={handleVoiceReady}
          />
          {submitError && (
            <p role="alert" className="mt-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">
              {submitError}{' '}
              <a href={submitErrorTarget.href} className="font-semibold underline">
                {submitErrorTarget.label}
              </a>
            </p>
          )}
          {submitNotice && (
            <p role="status" className="mt-2 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
              {submitNotice}
            </p>
          )}
          <button
            type="submit"
            disabled={submitting || !goal.trim()}
            className="mt-3 w-full rounded-lg bg-neutral-900 px-5 py-3 text-sm font-semibold text-white disabled:opacity-50 sm:w-auto"
          >
            {submitting
              ? 'Starting…'
              : plainDoor
                ? jobKind === 'browser'
                  ? typeof BROWSER_JOB_COST === 'number'
                    ? `Start the Browser task — ${BROWSER_JOB_COST} work credits`
                    : 'Start the Browser task'
                  : `Start the build — ${STUDIO_JOB_COST} credits`
                : jobKind === 'browser'
                ? typeof BROWSER_JOB_COST === 'number'
                  ? `Start the Browser task — ${BROWSER_JOB_COST} work credits`
                  : 'Start the Browser task'
                : workspaceInspection ? 'Verify workspace — 0 credits' : candidateEnabled && candidatePath.trim() ? `Reserve source candidate — ${invictaCreditRate(modelId,intensity,'studio')} credits` : `Start the build — ${invictaCreditRate(modelId, intensity, 'studio')} credits`}
          </button>
        </form>
      </section>

      <section id="workspace" className="mt-6 scroll-mt-20 rounded-2xl border border-neutral-200 p-4 sm:p-5">
        <h2 className="text-lg font-semibold text-neutral-900">Your workspace</h2>
        <p className="mt-1 text-sm font-medium text-neutral-800">
          Your workspace — your GitHub, your Supabase. Elevate never hosts your code.
        </p>
        <p className="mt-1 text-sm text-neutral-600">
          Connecting is an optional plug-in: chat, questions and plug-ins never need it. Jobs that work on code run in
          your own GitHub repository and your own Supabase project, created in your connected accounts. Elevate keeps
          only the account record — your plan, credits, and run ledger.
        </p>
        {connectionNotice && (
          <p role="status" className="mt-3 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
            {connectionNotice}
          </p>
        )}
        {connectError && (
          <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">
            {connectError}
          </p>
        )}
        {!workspaceKnown ? (
          <p className="mt-3 text-sm text-neutral-600">Loading your workspace…</p>
        ) : workspaceReady && workspace ? (
          <dl className="mt-3 space-y-2 text-sm">
            <div className="flex flex-wrap items-baseline gap-x-2">
              <dt className="font-semibold text-neutral-900">GitHub repository:</dt>
              <dd className="text-neutral-700">
                {workspace.githubRepoUrl && workspace.githubRepoFullName ? (
                  <a href={workspace.githubRepoUrl} target="_blank" rel="noreferrer" className="underline">
                    {workspace.githubRepoFullName}
                  </a>
                ) : (
                  (workspace.githubRepoFullName ?? '—')
                )}
              </dd>
            </div>
            <div className="flex flex-wrap items-baseline gap-x-2">
              <dt className="font-semibold text-neutral-900">Supabase project:</dt>
              <dd className="text-neutral-700">
                {workspace.supabaseProjectName ?? '—'}
                {workspace.supabaseProjectRef ? <span className="text-neutral-500"> · ref {workspace.supabaseProjectRef}</span> : null}
              </dd>
            </div>
            <div className="flex flex-wrap items-baseline gap-x-2">
              <dt className="font-semibold text-neutral-900">Status:</dt>
              <dd className="text-emerald-700">Ready — jobs run in this workspace.</dd>
            </div>
          </dl>
        ) : (
          <div className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
            <p className="font-semibold">Connect your accounts (optional)</p>
            <p className="mt-1">
              {workspace?.status === 'provisioning'
                ? 'Your workspace is being provisioned in your accounts — this page refreshes automatically.'
                : workspace?.status === 'error'
                  ? 'Workspace provisioning hit a problem. Reconnect the account below and we will retry provisioning automatically.'
                  : 'Connecting provisions a workspace in your own accounts, so jobs can run against your own repository and project. Nothing else waits on it: chat, questions and plug-ins work without it, and a job that needs your workspace will ask here and wait — free of charge — until you connect.'}
            </p>
            <ul className="mt-2 list-inside list-disc">
              <li>GitHub: {workspace?.githubConnected ? 'connected' : 'not connected'}</li>
              <li>Supabase: {workspace?.supabaseConnected ? 'connected' : 'not connected'}</li>
            </ul>
            {workspace?.lastError && <p className="mt-2 text-red-800">Last error: {workspace.lastError}</p>}
          </div>
        )}
      </section>

      {loadError && (
        <p role="alert" className="mt-4 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
          {loadError}
        </p>
      )}

      <section className="mt-8">
        <h2 className="text-lg font-semibold text-neutral-900">Your jobs</h2>
        {jobs.length === 0 ? (
          <p className="mt-2 text-sm text-neutral-600">
            {plainDoor ? 'No jobs yet. Start your first one above.' : 'No jobs yet. Direct your first job above.'}
          </p>
        ) : (
          <ul className="mt-3 divide-y divide-neutral-200 rounded-2xl border border-neutral-200">
            {jobs.map((job) => (
              <li key={job.id}>
                <button
                  type="button"
                  onClick={() => setSelectedRunId(selectedRunId === job.id ? null : job.id)}
                  className="flex w-full flex-col gap-1 px-4 py-3 text-left hover:bg-neutral-50"
                  aria-expanded={selectedRunId === job.id}
                >
                  <span className="line-clamp-2 text-sm font-medium text-neutral-900">{job.goal}</span>
                  <span className="text-xs text-neutral-500">
                    <span
                      className={`mr-1 rounded-full px-2 py-0.5 font-semibold ${
                        job.kind === 'browser' ? 'bg-indigo-100 text-indigo-900' : 'bg-neutral-200 text-neutral-700'
                      }`}
                    >
                      {job.kind === 'browser'
                        ? job.tier === 'work'
                          ? 'Browser task · does work'
                          : 'Browser task'
                        : 'Studio job'}
                    </span>
                    {job.waiting ? 'Waiting for connection' : job.status} · {job.steps.completed}/{job.steps.total} steps · {formatDate(job.created_at)}
                    {!plainDoor && (job.model || job.environment) && (
                      <>
                        {' · '}
                        {job.model == null && job.goal === 'Verify my workspace (read only)' ? 'Read-only · no model' : modelName(job.model) ?? 'Platform default model'}
                        {job.intensity ? ` (${job.intensity})` : ''}
                        {job.environment ? ` · ${environmentName(job.environment) ?? job.environment}` : ''}
                      </>
                    )}
                  </span>
                </button>
                {selectedRunId === job.id && (
                  <div className="border-t border-neutral-100 bg-neutral-50 px-4 py-3">
                    {detailLoading && (!detail || detail.run.id !== job.id) && <p className="text-sm text-neutral-500">{plainDoor ? 'Loading your job…' : 'Loading run ledger…'}</p>}
                    {detail && detail.run.id === job.id && (
                      <div className="space-y-4">
                        {(detail.kind ?? job.kind) === 'studio' && <InvictaReplayView runId={job.id} />}
                        <InvictaLiveView
                          runId={job.id}
                          kind={detail.kind ?? job.kind}
                          runStatus={detail.run.status}
                          goal={job.goal}
                          onProgress={handleVoiceProgress}
                        />
                        {detail.browser?.pendingConfirmation && (
                          <BrowserPaymentConfirmation
                            runId={job.id}
                            pending={detail.browser.pendingConfirmation}
                          />
                        )}
                        {detail.browser?.tier === 'work' && !detail.browser.pendingConfirmation && (
                          <p className="text-xs text-neutral-500">
                            {plainDoor
                              ? 'Do-work browser job — it can sign in with your vault login and submit forms. Every action it takes is listed below.'
                              : 'Do-work browser job — it can sign in with your vault login and submit forms. Every action it takes is receipted in the ledger below.'}
                          </p>
                        )}
                        {!TERMINAL_JOB_STATUSES.has(detail.run.status) && !detail.run.waiting && (
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg bg-white px-3 py-2 text-sm text-neutral-800 ring-1 ring-neutral-200">
                            <span className="font-medium text-neutral-900">
                              {(() => {
                                const active = detail.steps.find((step) =>
                                  ['running', 'in_progress', 'claimed', 'executing'].includes(step.status),
                                );
                                const next = detail.steps.find(
                                  (step) => !['completed', 'succeeded', 'verified', 'failed', 'skipped'].includes(step.status),
                                );
                                const current = active ?? next;
                                return current ? `Now: ${current.name}` : 'Finishing up';
                              })()}
                            </span>
                            <span className="text-neutral-500">
                              <ElapsedTimer fromIso={detail.run.created_at} toIso={detail.run.completed_at} />
                            </span>
                            <span className="text-neutral-500">
                              {detail.steps.filter((step) => ['completed', 'succeeded', 'verified'].includes(step.status)).length}/
                              {detail.steps.length} steps
                            </span>
                            <span className="text-neutral-500">Working — you can leave and come back; the job keeps running.</span>
                          </div>
                        )}
                        <div>
                          <h3 className="text-sm font-semibold text-neutral-900">Mission — steps &amp; owners</h3>
                          <p className="mt-0.5 text-xs text-neutral-500">Goal: {job.goal}</p>
                          {detail.steps.length > 0 && (
                            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-neutral-200" aria-hidden="true">
                              <div
                                className="h-full rounded-full bg-amber-500"
                                style={{
                                  width: `${Math.round(
                                    (detail.steps.filter((step) => ['completed', 'succeeded', 'verified'].includes(step.status)).length /
                                      detail.steps.length) *
                                      100,
                                  )}%`,
                                }}
                              />
                            </div>
                          )}
                          {detail.steps.length === 0 ? (
                            <p className="mt-1 text-sm text-neutral-600">No steps recorded yet.</p>
                          ) : (
                            <ol className="mt-2 space-y-1">
                              {detail.steps.map((step) => (
                                <li key={step.id} className="flex items-baseline justify-between gap-3 text-sm">
                                  <span className="text-neutral-800">
                                    {step.ordinal + 1}. {step.name}
                                    {step.specialist ? <span className="text-neutral-500"> · {step.specialist}</span> : null}
                                  </span>
                                  <span className="shrink-0 text-xs font-medium uppercase tracking-wide text-neutral-500">{missionStatusWord(step.status)}</span>
                                </li>
                              ))}
                            </ol>
                          )}
                        </div>
                        {detail.artifacts.length > 0 && (
                          <div>
                            <h3 className="text-sm font-semibold text-neutral-900">Artifacts</h3>
                            <ul className="mt-2 space-y-1 text-sm text-neutral-800">
                              {detail.artifacts.map((artifact) => (
                                <li key={artifact.id}>
                                  {artifact.uri ? (
                                    <a href={artifact.uri} className="underline" target="_blank" rel="noreferrer">
                                      {artifact.name}
                                    </a>
                                  ) : (
                                    artifact.name
                                  )}{' '}
                                  <span className="text-xs text-neutral-500">
                                    {artifact.artifact_type} · {artifact.status}
                                  </span>
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}
                        {(() => {
                          const delivery = parseInvictaDelivery(detail.run.result);
                          if (!delivery) return null;
                          const openItems = [
                            !delivery.testsVerified && 'Tests are not verified by this delivery',
                            !delivery.deploymentVerified && 'Deployment is not verified',
                            !delivery.readyToMerge && 'The branch is not merged',
                          ].filter(Boolean) as string[];
                          return (
                            <div>
                              <h3 className="text-sm font-semibold text-neutral-900">Delivery</h3>
                              <p className="mt-1 text-sm text-neutral-700">
                                Staged on a branch in your repository and verified by readback — every file
                                below was re-read from the commit before this delivery was recorded.
                              </p>
                              <ul className="mt-2 space-y-1 text-sm text-neutral-800">
                                <li>
                                  Branch:{' '}
                                  <a
                                    href={invictaDeliveryBranchUrl(delivery)}
                                    className="underline"
                                    target="_blank"
                                    rel="noreferrer"
                                  >
                                    {delivery.branch}
                                  </a>{' '}
                                  <span className="text-xs text-neutral-500">in {delivery.repo}</span>
                                </li>
                                <li>
                                  Commit:{' '}
                                  <a
                                    href={invictaDeliveryCommitUrl(delivery)}
                                    className="underline"
                                    target="_blank"
                                    rel="noreferrer"
                                  >
                                    {delivery.commit.slice(0, 10)}
                                  </a>
                                </li>
                              </ul>
                              <ul className="mt-2 space-y-1 text-sm text-neutral-800">
                                {delivery.files.map((file) => (
                                  <li key={file.path} className="flex items-baseline justify-between gap-3">
                                    <span>{file.path}</span>
                                    <span className="shrink-0 text-xs text-neutral-500">
                                      {file.blobSha.slice(0, 10)}
                                    </span>
                                  </li>
                                ))}
                              </ul>
                              {openItems.length > 0 && (
                                <p className="mt-2 text-xs text-neutral-500">
                                  {openItems.join('. ')}. Review the changes, then direct a follow-up job or
                                  merge when you are ready.
                                </p>
                              )}
                            </div>
                          );
                        })()}
                        {(() => {
                          const platformDelivery = parseInvictaPlatformDelivery(detail.run.result);
                          if (!platformDelivery) return null;
                          const openItems = [
                            !platformDelivery.testsVerified && 'Tests are not verified by this delivery',
                            !platformDelivery.deploymentVerified && 'Deployment is not verified',
                          ].filter(Boolean) as string[];
                          return (
                            <div>
                              <h3 className="text-sm font-semibold text-neutral-900">Delivery</h3>
                              <p className="mt-1 text-sm text-neutral-700">
                                Built in your Invicta workspace and verified by readback — every file
                                below was re-read from the workspace before this delivery was recorded.
                                It opens as a live preview; it is not deployed anywhere.
                              </p>
                              <ul className="mt-2 space-y-1 text-sm text-neutral-800">
                                {platformDelivery.files.map((file) => (
                                  <li key={file.path} className="flex items-baseline justify-between gap-3">
                                    <span>{file.path}</span>
                                    <span className="shrink-0 text-xs text-neutral-500">
                                      {file.contentDigest.slice(0, 10)}
                                    </span>
                                  </li>
                                ))}
                              </ul>
                              {detail.run.preview_url && (
                                <p className="mt-2 text-sm">
                                  <a
                                    href={detail.run.preview_url}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="font-semibold text-neutral-900 underline decoration-amber-500 decoration-2 underline-offset-2"
                                  >
                                    Open your page
                                  </a>
                                </p>
                              )}
                              {openItems.length > 0 && (
                                <p className="mt-2 text-xs text-neutral-500">
                                  {openItems.join('. ')}. Direct a follow-up job when you want more.
                                </p>
                              )}
                            </div>
                          );
                        })()}
                        {detail.run.status === 'completed' && (
                          <DeliveryHunks runId={detail.run.id} />
                        )}
                        {detail.run.status === 'completed' && (
                          <div>
                            <h3 className="text-sm font-semibold text-neutral-900">Your review</h3>
                            {review ? (
                              <p className="mt-1 text-sm text-neutral-700">
                                You {review.decision === 'approved' ? 'approved' : 'rejected'} this result
                                {review.at ? ` · ${formatDate(review.at)}` : ''}. You can change your decision
                                below — the latest one is the one that counts.
                              </p>
                            ) : (
                              <p className="mt-1 text-sm text-neutral-600">
                                {plainDoor
                                  ? 'Does this result do what you asked? Record your decision.'
                                  : 'Does this result do what you asked? Record your decision — it lands on the job\u2019s ledger.'}
                              </p>
                            )}
                            <div className="mt-2 flex flex-wrap gap-2">
                              <button
                                type="button"
                                disabled={reviewBusy || review?.decision === 'approved'}
                                onClick={() => void submitReview('approved')}
                                className="rounded-full bg-neutral-900 px-3.5 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
                              >
                                Approve this result
                              </button>
                              <button
                                type="button"
                                disabled={reviewBusy || review?.decision === 'rejected'}
                                onClick={() => void submitReview('rejected')}
                                className="rounded-full border border-neutral-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-neutral-800 disabled:opacity-50"
                              >
                                Reject this result
                              </button>
                            </div>
                            {reviewError && <p className="mt-2 text-sm text-red-700">{reviewError}</p>}
                          </div>
                        )}
                        <div>
                          <h3 className="text-sm font-semibold text-neutral-900">{plainDoor ? 'What happened' : 'Run ledger'}</h3>
                          {detail.events.length === 0 ? (
                            <p className="mt-1 text-sm text-neutral-600">No events recorded yet.</p>
                          ) : (
                            <ol className="mt-2 space-y-1">
                              {detail.events.map((event) => (
                                <li key={event.id} className="text-sm text-neutral-700">
                                  <span className="text-xs text-neutral-500">{formatDate(event.created_at)} · {event.event_type}</span>
                                  <br />
                                  {event.message}
                                </li>
                              ))}
                            </ol>
                          )}
                        </div>
                        {TERMINAL_JOB_STATUSES.has(detail.run.status) && (
                          <div className="flex flex-wrap gap-2">
                            {job.preview_url && (
                              <a
                                href={job.preview_url}
                                target="_blank"
                                rel="noreferrer"
                                className="rounded-full bg-neutral-900 px-3.5 py-1.5 text-xs font-semibold text-white"
                              >
                                Try your new page
                              </a>
                            )}
                            {job.preview_url && (
                              <a
                                href={job.preview_url}
                                target="_blank"
                                rel="noreferrer"
                                className="rounded-full border border-neutral-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-neutral-800"
                              >
                                View the changes
                              </a>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                setGoal(`Follow-up to "${job.goal}": `);
                                document.getElementById('direct-a-job')?.scrollIntoView({ behavior: 'smooth' });
                              }}
                              className="rounded-full border border-neutral-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-neutral-800"
                            >
                              Edit with the crew
                            </button>
                          </div>
                        )}
                        {job.preview_url && (
                          <a href={job.preview_url} target="_blank" rel="noreferrer" className="inline-block text-sm font-semibold text-neutral-900 underline">
                            Open preview
                          </a>
                        )}
                      </div>
                    )}
                    {!detailLoading && (!detail || detail.run.id !== job.id) && (
                      <p className="text-sm text-neutral-500">Run detail could not be loaded.</p>
                    )}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section id="connected-accounts" className="mt-8 rounded-2xl border border-neutral-200 p-4 sm:p-5 scroll-mt-20">
        <h2 className="text-lg font-semibold text-neutral-900">Connected accounts</h2>
        {!account ? (
          <p className="mt-2 text-sm text-neutral-600">Loading connected accounts…</p>
        ) : account.connections.length === 0 ? (
          <p className="mt-2 text-sm text-neutral-600">
            Connection status is unavailable right now. Your GitHub and Supabase accounts are what your workspace above is
            built in — their live status will appear here.
          </p>
        ) : (
          <ul className="mt-3 space-y-3">
            {account.connections.map((provider) => (
              <li key={provider.provider} className="flex flex-col gap-1 rounded-xl bg-neutral-50 px-4 py-3">
                <span className="text-sm font-semibold text-neutral-900">{provider.displayName}</span>
                {provider.connection ? (
                  <span className="text-sm text-neutral-700">
                    Connected
                    {provider.connection.accountLogin ? ` as ${provider.connection.accountLogin}` : ''}
                    {provider.connection.accountName ? ` (${provider.connection.accountName})` : ''} · since{' '}
                    {formatDate(provider.connection.connectedAt)}
                  </span>
                ) : (
                  <>
                    <span className="text-sm text-neutral-600">
                      Not connected yet. Connecting is optional — it lets Invicta provision a workspace in your own
                      accounts for jobs that run on your code — see <a href="#workspace" className="font-medium underline">Your workspace</a> above.
                    </span>
                    <button
                      type="button"
                      onClick={() => void connectProvider(provider.provider)}
                      disabled={connectingProvider !== null || !provider.platformConfigured}
                      className="mt-1 w-fit rounded-lg bg-neutral-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
                    >
                      {connectingProvider === provider.provider
                        ? 'Connecting…'
                        : provider.platformConfigured
                          ? `Connect ${provider.displayName}`
                          : `${provider.displayName} connection is not available yet`}
                    </button>
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      {grade && (
        <section id="site-grade" className="mt-6 rounded-2xl border border-neutral-200 p-4 sm:p-5 scroll-mt-20">
          <h2 className="text-lg font-semibold text-neutral-900">Your site grade</h2>
          <p className="mt-1 text-sm font-medium text-neutral-800">
            Your site grade: {grade.gradeName}
            {gradePlanName ? ` (${gradePlanName} plan)` : ''}
          </p>
          <p className="mt-2 text-sm text-neutral-600">
            Credits used this period: {grade.consumedThisPeriod} / {grade.ceiling}
          </p>
          <div
            className="mt-2 h-2 w-full overflow-hidden rounded-full bg-neutral-200"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={grade.ceiling}
            aria-valuenow={Math.min(grade.consumedThisPeriod, grade.ceiling)}
            aria-label={`Credits used this period: ${grade.consumedThisPeriod} of ${grade.ceiling}`}
          >
            <div className="h-full rounded-full bg-neutral-900" style={{ width: `${gradeMeterPercent}%` }} />
          </div>
          {grade.nextGradeName ? (
            <p className="mt-3 text-sm text-neutral-600">
              If you go over {grade.ceiling} credits in a period, your site automatically upgrades to{' '}
              {grade.nextGradeName}
              {grade.nextPlanPriceCents !== null
                ? ` at ${formatPriceCents(grade.nextPlanPriceCents)}/mo from your next renewal`
                : ' from your next renewal'}{' '}
              — Terms Addendum v{INVICTA_ADDENDUM_VERSION}
            </p>
          ) : (
            <p className="mt-3 text-sm text-neutral-600">
              {grade.gradeName} is the top grade — no higher tier; extra work runs on credit packs. — Terms Addendum v
              {INVICTA_ADDENDUM_VERSION}
            </p>
          )}
        </section>
      )}

      <section id="credit-history" className="mt-6 rounded-2xl border border-neutral-200 p-4 sm:p-5 scroll-mt-20">
        <h2 className="text-lg font-semibold text-neutral-900">Credit history</h2>
        {!account ? (
          <p className="mt-2 text-sm text-neutral-600">Loading credit history…</p>
        ) : account.creditLedger.length === 0 ? (
          <p className="mt-2 text-sm text-neutral-600">No credit activity yet.</p>
        ) : (
          <ul className="mt-3 divide-y divide-neutral-100">
            {account.creditLedger.map((entry) => {
              const isGradeUpgrade = entry.operation === GRADE_UPGRADE_OPERATION;
              const fromGrade =
                typeof entry.metadata?.from_grade === 'string' ? entry.metadata.from_grade : null;
              const toGrade = typeof entry.metadata?.to_grade === 'string' ? entry.metadata.to_grade : null;
              return (
                <li
                  key={entry.id}
                  className={`flex items-baseline justify-between gap-3 py-2 text-sm ${isGradeUpgrade ? 'rounded-lg bg-indigo-50 px-2' : ''}`}
                >
                  <span className="text-neutral-800">
                    {isGradeUpgrade ? (
                      <span className="font-semibold text-indigo-900">
                        {fromGrade && toGrade
                          ? `Automatic upgrade: ${fromGrade} → ${toGrade} — Terms Addendum`
                          : humanizeLedgerToken(entry.operation)}
                      </span>
                    ) : (
                      humanizeLedgerToken(entry.operation)
                    )}{' '}
                    {humanizeLedgerToken(entry.source) ? (
                      <span className="text-neutral-500">· {humanizeLedgerToken(entry.source)}</span>
                    ) : null}
                  </span>
                  <span className="shrink-0 text-neutral-600">
                    <span className={entry.credits_delta < 0 ? 'font-medium text-red-700' : 'font-medium text-emerald-700'}>
                      {entry.credits_delta > 0 ? '+' : ''}
                      {entry.credits_delta}
                    </span>{' '}
                    · balance {entry.balance_after} · {formatDate(entry.created_at)}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section id="billing" className="mt-6 rounded-2xl border border-neutral-200 p-4 sm:p-5 scroll-mt-20">
        <h2 className="text-lg font-semibold text-neutral-900">Billing</h2>
        <p className="mt-1 text-sm text-neutral-600">
          Manage your Invicta subscription, payment method, and invoices in Store billing. Plan changes and credit packs
          live on the Invicta plan page.
        </p>
        <div className="mt-3 flex flex-col gap-3 sm:flex-row">
          <Link
            href="/store/account/billing"
            className="inline-flex items-center justify-center rounded-lg bg-neutral-900 px-5 py-3 text-sm font-semibold text-white"
          >
            Manage billing
          </Link>
          <Link
            href="/store/apps/invicta"
            className="inline-flex items-center justify-center rounded-lg border border-neutral-300 px-5 py-3 text-sm font-semibold text-neutral-900"
          >
            View Invicta plans
          </Link>
        </div>
      </section>
    </div>
  );
}

