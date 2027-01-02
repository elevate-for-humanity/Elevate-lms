import {applyExactRepairEdit} from './paris-exact-edit.mjs';
import {githubApiFetch} from './github-api-transport.mjs';
import {AsyncLocalStorage} from 'node:async_hooks';
const repairRequestDeadline = new AsyncLocalStorage<number>();
import {applyAnchoredRepairEdit, checkReplaceBudget, clearReplaceHistoryForPath, correctiveSourceSpan, literalEscapeCandidates, normalizeEscapedProposal, initialStrategyStopState, recordStrategyStop, strategyBreakerTripped, recordBarredEdit, checkBarredEditSource, recordBarredRepeat, groundedReplaceAnchor, anchorExistsInSource, clearBarredEditsForPath, seedBarredEditsFromHistory} from './paris-edit-recovery.mjs';
import {courseDiagnosticQuery} from './paris-course-repair-evidence.mjs';
import {needsSurfaceDiscovery,rankSourcePaths,rememberSourcePaths,focusedSourceExcerpt,workflowLogPathReferences,workflowLogSourcePaths} from './paris-source-discovery.mjs';
import {missingRepairDeliverables,isApplicationSourceCorrection,isRegressionTestPath} from './paris-repair-deliverables.mjs';
import {extractGoalParts,addressedGoalPartsAfterWrite,missingGoalParts,goalPartsDirective,outstandingGoalTurn} from './paris-goal-parts.mjs';
import {rememberVerifiedRepairSource,discardChangedRepairSource,repairPlannerObservations} from './paris-source-evidence.mjs';
import {failedWorkflowLogExcerpt,failedWorkflowJobGuidance} from './paris-workflow-evidence.mjs';
import {checkInspectionBudget,recoverRepeatedInspection,recoverRepeatedDirectoryInspection,restoreInspectionHistory,invalidateInspectionPath} from './paris-inspection-budget.mjs';
import {rememberApplicationReads, failedLearnerPreflight, hasApplicationSourceCorrection,nextRepairActionConstraint,assertCommittedWriteReadback,restoreNewRegressionTests,plannerProgressGate,plannerWriteOnlyMode,writeOnlyActionConstraint,recordVerifiedReadPath,verifiedApplicationReadCount,PARIS_PLANNER_NO_WRITE_PROGRESS,plannerDeliverableGate,plannerDeliverableMode,deliverableActionConstraint,PARIS_PLANNER_DELIVERABLE_INCOMPLETE,plannerProgressMarkers,turnMadeProgress,nextNoProgressStreak,plannerNoProgressGate,plannerSettleRefusal,PARIS_PLANNER_NO_PROGRESS} from './paris-action-loop.mjs';
import {bindRepairWorkflowInspection,bindVerifiedFailedWorkflowInspection,isCompleteWorkflowJobInventory,isMissingWorkflowApiError} from './paris-workflow-target.mjs';
import {normalizeAttemptLedger,recordRefusedAttempt,refusedAttemptDecision,summarizeRefusedAttempts} from './paris-attempt-ledger.mjs';
import {resolveOwnedModelConnection} from '@/lib/ai/providers/owned-model-config.mjs';
import {budgetRepairMessages,repairCompletionTokens,REPAIR_INFERENCE_TIMEOUT_MS,REPAIR_MODEL_PROBE_TIMEOUT_MS} from './repair-inference-budget.mjs';
import {budgetRepairTurn,parisTurnReserveMs} from './repair-inference-time-budget.mjs';
import {retryRepairInference} from './repair-inference-retry.mjs';
import { probeOwnedModel } from '@/lib/ai/providers/owned-model-health.mjs';
import { ownedContextTokensForTier } from '@/lib/ai/providers/elevate';
import { NextResponse } from 'next/server';
import { aiChat, firstAvailableRepairFallbackProvider } from '@/lib/ai/ai-service';
import { classifyOwnedModelFailure } from '@/lib/ai/runtime/repair-inference-fallback.mjs';
import { createSupabaseRepairEventStore, recordRepairEvent } from '@/lib/ai/runtime/repair-governance';
import type { ChatCompletionResult } from '@/lib/ai/types';
import {requireAdminClient} from '@/lib/supabase/admin';
import {executePaidInference,recordProviderUsage,reservePaidInference,paidArtifactFingerprint,usageFromChatResult} from '@/lib/ai/paid-inference-gateway';
import { hydrateProcessEnv } from '@/lib/secrets';
import { getGitHubHeaders, getGitHubToken, githubApiErrorMessage, verifyGitHubBranchAuthority } from '@/lib/devstudio/github-token';
import { classifySearchFailure, type SearchFallback } from './github-search-fallback';
import { getGitHubAppToken } from '@/lib/devstudio/github-app-token';
import { logger } from '@/lib/logger';
import { PARIS_SYSTEM_IDENTITY } from '@/lib/ai/paris-identity';
import { LONG_JOB_DEADLINE_MS } from '@/lib/ai/deadline-chain';
import { PARIS_REPAIR_ACTION_POLICY, PARIS_REPAIR_WRITE_ONLY_POLICY, PARIS_REPAIR_DELIVERABLE_POLICY } from './paris-repair-action-policy.mjs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

const REPOSITORY = 'elevate-for-humanity/Elevate-lms';
const BASE_BRANCH = 'main';
const GH_API = 'https://api.github.com';
// Operator-tunable limits; mirrored by lib/devstudio/paris-repair-scope.mjs.
const repairSetting = (name: string, fallback: number) => {
  const value = Number(process.env[name]);
  return Number.isSafeInteger(value) && value > 0 ? value : fallback;
};
const MAX_TURNS = repairSetting('PARIS_REPAIR_MAX_TURNS', 40);
const MAX_WRITES = repairSetting('PARIS_REPAIR_MAX_FILES', 100);
// Deliverable-completion extension (patch-gate starvation cure, 2026-12-27):
// a checkpoint that spent the whole turn budget with its source correction
// committed but its regression test never created (nine production rows at
// exactly 38 inspections / 1 write / 0 tests) is not restarted and does not
// re-plan — it resumes for a bounded number of additional turns in
// deliverable mode, with the missing deliverable as the only reachable
// work. The extension is spent only by turns actually executed past
// MAX_TURNS and is persisted in the checkpoint, so it cannot be re-earned
// by continuations within the same checkpoint lineage.
const DELIVERABLE_EXTENSION_TURNS = repairSetting('PARIS_REPAIR_DELIVERABLE_EXTENSION_TURNS', 6);
const MAX_READ_CHARS = 16_000;
// A transient gateway fault must not discard a repair that already inspected
// and understood the source. Retry the same turn a few times, and only treat it
// as a retryable infrastructure failure (never a "no verifiable change") when
// the provider stays down.
// Keep a reserve for GitHub validation and durable failure reporting within the
// 40-minute Actions prepare job. The deadline survives planner continuations.
const REPAIR_PLANNING_BUDGET_MS = repairSetting('PARIS_REPAIR_BUDGET_MINUTES', 90) * 60_000;
const REPAIR_TURN_RESERVE_MS = REPAIR_INFERENCE_TIMEOUT_MS + REPAIR_MODEL_PROBE_TIMEOUT_MS + 30_000;

type AgentAction =
  | { type: 'search'; query: string }
  | { type: 'workflow_log'; runId: number; jobId: number }
  | { type: 'list'; path: string }
  | { type: 'read'; path: string }
  | { type: 'replace'; path: string; old: string; replacement: string; message?: string }
  | { type: 'create'; path: string; content: string; message?: string }
  | { type: 'complete'; summary: string };

function jsonObject(content: string): Record<string, unknown> {
  const cleaned = content
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '');
  const parsed = JSON.parse(cleaned);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Internal engineering planner returned a non-object response.');
  }
  return parsed as Record<string, unknown>;
}

function normalizePath(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/{2,}/g, '/').trim();
}

/** Broad application repairs remain allowed. Authorization, validation and
 * release controls require a separately reviewed change, never self-approval. */
/**
 * Typed blocked-path reasons (PR1, #2070). Previously blockedPath() returned
 * a bare boolean, so a denied secret, a protected control path and a
 * malformed traversal all collapsed into one receipt. The block is unchanged.
 * NOTE: this definition is intentionally self-contained in this file —
 * tests/worker/paris-own-engine-handoff.test.mjs evaluates this file with
 * import lines stripped, so it cannot import the pure copy. Keep in sync
 * with ./paris-blocked-path.ts (unit-tested there; equivalence is verified
 * by the validation harness in the PR notes).
 */
export type BlockedPathReason =
  | 'ALLOWED'
  | 'DENIED_INVALID'
  | 'DENIED_SECRET'
  | 'DENIED_PROTECTED';

export function blockedPathReason(path: string): BlockedPathReason {
  if (
    !path ||
    path.includes('..') ||
    path.startsWith('/') ||
    path === '.git' ||
    path.startsWith('.git/') ||
    /(?:^|\/)(?:node_modules|\.next)(?:\/|$)/.test(path)
  ) {
    return 'DENIED_INVALID';
  }
  if (/(?:^|\/)(?:\.env(?:\.[^/]*)?|[^/]*\.(?:pem|key|p12|pfx)|id_(?:rsa|ed25519)[^/]*)$/i.test(path)) return 'DENIED_SECRET';
  if (
    /^(?:apps\/admin\/app\/api\/(?:cron\/paris-code-repair|dev-studio|internal)(?:\/|$)|lib\/ai\/paid-inference[^/]*|\.github(?:\/|$)|scripts(?:\/|$)|lib\/(?:devstudio|ai\/runtime|auth|rbac|supabase|secrets)(?:\/|\.|$)|lib\/paris-workflow-identity\.ts$|AGENTS\.md$|Dockerfile(?:\.|$)|(?:package(?:-lock)?\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml)$)/.test(path) ||
    /(?:^|\/)(?:tsconfig[^/]*\.json|vitest\.config\.[^/]+|eslint\.config\.[^/]+|\.npmrc|AGENTS\.md)$/.test(path) ||
    /^(?:tests\/unit\/(?:course-builder-live-preview|course-builder-assessment-preview|paris-course-integration)\.test\.tsx?|tests\/worker\/approved-picture-timeline\.test\.mjs)$/.test(path)
  ) {
    return 'DENIED_PROTECTED';
  }
  return 'ALLOWED';
}

/** Broad application repairs remain allowed. Authorization, validation and
 * release controls require a separately reviewed change, never self-approval. */
export function blockedPath(path: string): boolean {
  return blockedPathReason(path) !== 'ALLOWED';
}

async function githubHeaders(): Promise<HeadersInit> {
  return getGitHubHeaders();
}

async function githubJson(path: string, init: RequestInit = {}) {
  // Every GitHub call goes through the retrying transport: a transient
  // GitHub stall on a read no longer kills the request as an unattributed
  // timeout (or discards a completed turn via the checkpoint finally), and
  // transport exhaustion is attributed as PARIS_GITHUB_TRANSPORT_FAILURE.
  // Writes are never replayed by the transport.
  const response = await githubApiFetch(`${GH_API}/repos/${REPOSITORY}${path}`, {
    ...init,
    headers: {
      ...(await githubHeaders()),
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json',
      ...(init.headers ?? {}),
    },
    cache: 'no-store',
  }, {bufferBody: true, deadlineMs: repairRequestDeadline.getStore()});
  const text = await response.text();
  if (!response.ok) {
    let payload: any = {};
    try { payload = text ? JSON.parse(text) : {}; } catch { /* HTTP status is authoritative; never log raw gateway HTML. */ }
    // A 403 on branch creation is a distinct receipt, not a generic failure.
    if (response.status === 403 && path.startsWith('/git/refs') && init.method === 'POST') {
      throw new Error(
        `${githubApiErrorMessage(response.status, path)}; provider message: ${String(payload?.message ?? '').slice(0, 140)}`,
      );
    }
    throw new Error(
      `GitHub API ${response.status} for ${path}: ${githubApiErrorMessage(response.status, path)}; provider message: ${String(payload?.message ?? '').slice(0, 140)}`,
    );
  }
  return text ? JSON.parse(text) : {};
}

async function createTaskBranch(taskId: string) {
  // Pre-flight branch authority (PR1, #2070): fail with GITHUB_APP_403_BRANCH
  // before attempting POST /git/refs, instead of after a failed create.
  const branchToken = await getGitHubToken();
  if (!branchToken) throw new Error('GitHub authentication is not configured. Bind GitHub App credentials in the server runtime or add GITHUB_TOKEN in Dev Studio > Secrets.');
  await verifyGitHubBranchAuthority(branchToken);
  const base = await githubJson(`/git/ref/heads/${encodeURIComponent(BASE_BRANCH)}`);
  const baseSha = String(base?.object?.sha ?? '');
  if (!baseSha) throw new Error('Could not resolve the canonical main branch SHA.');
  const branch = `studio/${taskId.slice(0, 8)}-${Date.now().toString(36)}`;
  await githubJson('/git/refs', {
    method: 'POST',
    body: JSON.stringify({ ref: `refs/heads/${branch}`, sha: baseSha }),
  });
  return { branch, baseSha };
}

async function readFile(path: string, branch: string, task = '') {
  const normalized = normalizePath(path);
  if (blockedPath(normalized)) throw new Error(`Repository path is not allowed. [${blockedPathReason(normalized)}]`);
  const data = await githubJson(
    `/contents/${normalized.split('/').map(encodeURIComponent).join('/')}?ref=${encodeURIComponent(branch)}`,
  );
  if (Array.isArray(data) || data.type !== 'file') throw new Error(`${normalized} is not a file.`);
  const content = Buffer.from(String(data.content ?? ''), 'base64').toString('utf8');
  return {
    path: normalized,
    sha: String(data.sha ?? ''),
    content,
    excerpt: focusedSourceExcerpt(content, task, MAX_READ_CHARS),
  };
}

async function listDirectory(path: string, branch: string) {
  const normalized = normalizePath(path);
  if (normalized && blockedPath(`${normalized}/`)) throw new Error(`Repository path is not allowed. [${blockedPathReason(`${normalized}/`)}]`);
  const data = await githubJson(
    `/contents${normalized ? '/' + normalized.split('/').map(encodeURIComponent).join('/') : ''}?ref=${encodeURIComponent(branch)}`,
  );
  if (!Array.isArray(data)) throw new Error(`${normalized} is not a directory.`);
  return data.filter((entry: any) =>
    ['file', 'dir'].includes(entry.type) && typeof entry.path === 'string' &&
    !blockedPath(entry.type === 'dir' ? `${normalizePath(entry.path)}/` : normalizePath(entry.path)),
  ).slice(0, 80).map((entry: any) => ({ path: entry.path, type: entry.type }));
}

function rejectedSourceRead(error: unknown): boolean {
  const message = error instanceof Error ? error.message : '';
  return /^Repository path is not allowed\./.test(message) ||
    /^GitHub API 404 for \/contents/.test(message) ||
    / is not a (?:file|directory)\.$/.test(message);
}

async function rejectedReadFeedback(path: string, branch: string): Promise<string> {
  const message = `READ_REJECTED ${path} [${blockedPathReason(normalizePath(path))}]: use list to discover an allowed application path. No source was read or changed.`;
  // Protected paths remain opaque. Only discover ancestors of allowed paths.
  if (blockedPath(path)) return message;
  const parts = path.replace(/\/+$/, '').split('/').filter(Boolean);
  // A guessed path can contain a task-branch name several directories deep.
  // Preserve the three-read discovery bound, but always reach a real boundary:
  // nearest parent, top-level application directory, then repository root.
  // Every listing retains protected-path and credential filtering.
  const directories = [...new Set([parts.slice(0, -1).join('/'), parts[0] || '', ''])];
  for (const directory of directories) {
    try {
      const entries = await listDirectory(directory, branch);
      return `${message}\nLIST ${directory || '/'}: ${JSON.stringify(entries)}`;
    } catch (error) {
      // Authorization, timeouts and provider failures must still fail closed.
      if (!rejectedSourceRead(error)) throw error;
      if (!directory) return message;
    }
  }
  return message;
}

async function writeFile(input: {
  path: string;
  content: string;
  branch: string;
  sha?: string;
  message: string;
}) {
  const normalized = normalizePath(input.path);
  if (blockedPath(normalized)) throw new Error(`Repository path is not allowed. [${blockedPathReason(normalized)}]`);
  // Workflow file updates require the configured App's workflow permission.
  // Use that explicit identity for this operation, before sending any write.
  let workflowHeaders: HeadersInit | undefined;
  if (normalized.startsWith('.github/workflows/')) {
    const token = await getGitHubAppToken({requireWorkflowWrite:true});
    if (!token) throw Error('PARIS_WORKFLOW_APP_AUTHORITY_REQUIRED');
    workflowHeaders = { Authorization: `Bearer ${token}` };
  }
  const result = await githubJson(
    `/contents/${normalized.split('/').map(encodeURIComponent).join('/')}`,
    {
      method: 'PUT',
      ...(workflowHeaders ? { headers: workflowHeaders } : {}),
      body: JSON.stringify({
        message: input.message,
        content: Buffer.from(input.content, 'utf8').toString('base64'),
        branch: input.branch,
        ...(input.sha ? { sha: input.sha } : {}),
      }),
    },
  );
  const contentSha=String(result?.content?.sha ?? '');
  const commitSha=String(result?.commit?.sha ?? '');
  if(!/^[a-f0-9]{40}$/.test(contentSha)||!/^[a-f0-9]{40}$/.test(commitSha))
    throw Error('PARIS_SOURCE_WRITE_RECEIPT_REQUIRED');
  // Read the actual committed Git object and current task-branch ref before
  // telling the planner a write succeeded. A successful PUT alone is not a
  // validated source change; an ambiguous result stays a failed operation.
  const committed=await githubJson(
    `/contents/${normalized.split('/').map(encodeURIComponent).join('/')}?ref=${commitSha}`);
  const ref=await githubJson(`/git/ref/heads/${encodeURIComponent(input.branch)}`);
  const observedContent=Buffer.from(String(committed?.content??''),'base64').toString('utf8');
  assertCommittedWriteReadback({
    expectedContent:input.content,observedContent,
    commitSha,branchSha:String(ref?.object?.sha??''),
    expectedBlobSha:contentSha,observedBlobSha:String(committed?.sha??''),
  });
  return {path:normalized,contentSha,commitSha};
}

export type SearchCodeResult = {
  matches: Array<{ path: string; name: string; matches: string[] }>;
  /** Distinguishes "no matches" from "search unavailable, tree fallback used". */
  searchFallback: SearchFallback;
};

export async function searchCode(query: string): Promise<SearchCodeResult> {
  const q = query.trim().slice(0, 500);
  if (!q) return { matches: [], searchFallback: 'none' };
  const response = await fetch(
    `https://api.github.com/search/code?q=${encodeURIComponent(`${q} repo:${REPOSITORY}`)}&per_page=10`,
    {
      headers: {
        ...(await githubHeaders()),
        Accept: 'application/vnd.github.text-match+json',
      },
      cache: 'no-store',
      signal: AbortSignal.timeout(30_000),
    },
  );
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    // Search has an independent GitHub rate limit. Let the repair planner
    // continue with known-file reads instead of consuming another inference
    // turn retrying an unavailable search endpoint.
    // Code search is optional discovery. Private repository installations may
    // authorize Contents while denying Search (403). In that case use the
    // already supported list/read path instead of failing the repair.
    if (response.status === 401) {
      // Search can reject job/App identities independently of Contents. A 401
      // is optional discovery only when this exact credential still reads main.
      const repository = await fetch(`${GH_API}/repos/${REPOSITORY}/git/ref/heads/main`, {
        headers: await githubHeaders(), redirect: 'error', cache: 'no-store',
        signal: AbortSignal.timeout(8000),
      });
      if (repository.ok) return { matches: [], searchFallback: classifySearchFailure(401, true) };
      throw new Error(`GitHub repository authorization failed: ${repository.status}`);
    }
    if (response.status === 403 || response.status === 429) {
      // Record the fallback instead of silently returning no matches (#2070):
      // the repair receipt can now tell search-unavailable from no-results.
      return { matches: [], searchFallback: classifySearchFailure(response.status) };
    }
    throw new Error(`GitHub code search failed: ${response.status}`);
  }
  const matches = (Array.isArray(payload.items) ? payload.items : [])
    .filter((item: any) => typeof item.path === 'string' && !blockedPath(normalizePath(item.path)))
    .map((item: any) => ({
    path: item.path,
    name: item.name,
    matches: Array.isArray(item.text_matches)
      ? item.text_matches.slice(0, 3).map((match: any) => match.fragment)
      : [],
  }));
  return { matches, searchFallback: 'none' };
}

function suggestedSourcePaths(query: string, tree: Array<{ type: string; path: string }> = [], task = '') {
  return rankSourcePaths(query, tree.filter(entry => !blockedPath(entry.path)), task);
}

function parseAction(value: Record<string, unknown>): AgentAction {
  if (value.type === 'workflow_log') {
    const runId=Number(value.runId),jobId=Number(value.jobId);
    if(!Number.isSafeInteger(runId)||runId<1||!Number.isSafeInteger(jobId)||jobId<1)
      throw Error('PARIS_WORKFLOW_LOG_ID_INVALID');
    return {type:'workflow_log',runId,jobId};
  }

  const type = String(value.type ?? '');
  if (type === 'search') {
    const query = String(value.query ?? '').trim();
    if (!query) throw new Error('Engineering action search is missing query.');
    return { type, query };
  }
  if (type === 'read') {
    const path = normalizePath(value.path);
    if (!path) throw new Error('Engineering action read is missing path.');
    return { type, path };
  }
  if (type === 'list') {
    return { type, path: normalizePath(value.path) };
  }
  if (type === 'replace') {
    const path = normalizePath(value.path);
    const {old, replacement} = value;
    // An omitted replacement is not consent to delete source. Require literal strings.
    if (!path || typeof old !== 'string' || !old || typeof replacement !== 'string')
      throw new Error('Engineering replace requires path, exact old text, and an explicit string replacement.');
    return {
      type,
      path,
      old,
      replacement,
      message: typeof value.message === 'string' ? value.message : undefined,
    };
  }
  if (type === 'create') {
    const path = normalizePath(value.path);
    const content = value.content;
    // Reject malformed planner data before any GitHub write or UTF-8 encoding.
    // Coercion can commit "[object Object]" or silently replace lone surrogates.
    // Reject raw binary NUL consistently with exact replacement admission.
    if (!path || typeof content !== 'string' || !content.trim() || content.includes('\0') || /[\uD800-\uDFFF]/u.test(content))
      throw new Error('Engineering create requires path and nonempty, valid Unicode source text.');
    return {
      type,
      path,
      content,
      message: typeof value.message === 'string' ? value.message : undefined,
    };
  }
  if (type === 'complete') {
    return { type, summary: String(value.summary ?? 'Internal engineering task completed.').trim() };
  }
  throw new Error(`Unsupported engineering action: ${type || 'missing'}`);
}

export type ParisRepairCheckpoint = {
  version: 1; boundedCpuEdits?: boolean; verifiedSourceRead?: boolean; startedAt?: string; budgetRunId?: number; branch: string; baseSha: string; headSha: string; nextTurn: number;
  observations: string[]; changedFiles: string[]; newRegressionTests: string[];
  inspectionHistory?: string[]; editHistory?: string[]; strategyStop?: {stops:number}; discoveredFiles?: string[]; sourceEvidence?: Record<string, unknown>;
  barredEdits?: {entries:{key:string;path:string;lines:string[];recheckSource?:boolean}[];repeats:number}; goalPartsAddressed?: number[]; lastIncompleteGoal?: string;
  zeroWriteCorrectionUsed?: boolean;
  forcedDeliverableTurns?: number; deliverableExtensionTurns?: number; deliverableCorrectionUsed?: boolean;
  surfaceDiscoverySha?: string;
  attemptLedger?: {entries:{key:string;kind:string;path:string;reason:string;reasonClass:string;at?:string}[]};
  inferenceStrikes?: number; forcedWriteTurns?: number; noProgressTurns?: number;
  crewCorrective?: boolean; noProgressAnswerOffered?: boolean;
  verifiedReadPaths?: string[];
  verifiedSourceExcerpts?: Array<{path:string;sha:string;excerpt:string}>;
  commits: string[]; writes: number; summary: string; complete: boolean;
};
type RepairContinuation = {
  checkpoint?: ParisRepairCheckpoint;
  runId?: number;
  getRebasedBarredEdits?: (baseSha: string) => ParisRepairCheckpoint['barredEdits'];
  sourceEvidence?: Record<string, unknown>;
  /** Set by the caller when this claim resumes a checkpoint under the
   * audited deliverable-gate recovery class: the resumed attempt starts
   * with a fresh forced-deliverable allowance instead of inheriting the
   * exhausted counter that settled the previous attempt. */
  deliverableResume?: boolean;
  /** Set by the caller when the owned model was classified not-ready
   * (or its retry budget was exhausted) before this staging call: the
   * turns below run on the first available configured fallback
   * provider, with the engagement recorded (Item 7, Dec 28, 2026). */
  providerFallback?: boolean;
  save: (checkpoint: ParisRepairCheckpoint) => Promise<void>;
};

export async function stageParisCodeRepair(task: string, repairId?: string, actorId?: string, continuation?: RepairContinuation) {
  // Reserve 15 seconds for the durable checkpoint write and route response.
  return repairRequestDeadline.run(Date.now() + LONG_JOB_DEADLINE_MS,
    () => stageParisCodeRepairWithinRequest(task, repairId, actorId, continuation));
}

async function stageParisCodeRepairWithinRequest(task: string, repairId?: string, actorId?: string, continuation?: RepairContinuation) {
  await hydrateProcessEnv().catch(() => undefined);

  if(!actorId)return NextResponse.json({error:'PARIS repair actor is required.'},{status:403});
  const db=await requireAdminClient();
  // Direct callers and resumed turns must satisfy the same current-owner
  // policy as the OwnEngine adapter before model calls or repository writes.
  const owner=await db.from('profiles').select('role').eq('id',actorId).maybeSingle();
  if(owner.error||!['admin','super_admin'].includes(owner.data?.role??''))
    return NextResponse.json({error:'PARIS_AUTOPILOT_OWNER_AUTHORITY_REQUIRED'},{status:403});
  let provider=(process.env.AI_PROVIDER??'elevate').trim().toLowerCase();
  // Repair-path fallback engagement (Item 7, Dec 28, 2026): when the
  // owned model is NOT READY in the configuration sense — or a prior
  // attempt exhausted its retry budget and the caller flagged this
  // staging call — the repair's turns run on the first available
  // provider from the configured chain (AI_PROVIDER_ORDER) instead of
  // dying as OWNED_MODEL_NOT_READY. The engagement is recorded on the
  // repair's governance log below (event 'inference-fallback', naming
  // the provider used) and in the checkpoint observations. Transient
  // verdicts never engage: busy is not dead, those keep deferring.
  let fallbackEngagement:{provider:string,kind:string,reason:string}|null=null;
  const engageFallback=(kind:string,reason:string):boolean=>{
    const fallback=firstAvailableRepairFallbackProvider();
    if(!fallback)return false;
    fallbackEngagement={provider:fallback,kind,reason};
    provider=fallback;
    return true;
  };
  if(provider==='elevate' && continuation?.providerFallback){
    engageFallback('not-ready','caller-classified-owned-model-not-ready');
  }
  // The cold-start readiness probe is only needed before the first turn. On a
  // planner continuation the owned model just served the previous turn, so
  // probing again spends 55s of the Admin route's 300s request budget and can
  // push an edit-sized turn (up to 210s inference + GitHub write/readback) past
  // the platform deadline, which surfaces as an unattributed HTTP 502. A model
  // that goes down between turns is reported by the inference path itself.
  if(provider==='elevate' && !continuation?.checkpoint){
    // The probe verifies the tier the turns below will actually use:
    // repair inference expresses the GPU preference (see ownedTier), so
    // the readiness gate probes with the same preference — and the
    // probe's request is what wakes the scale-to-zero GPU tier ahead
    // of the first turn it gates.
    const owned = await probeOwnedModel({timeoutMs:REPAIR_MODEL_PROBE_TIMEOUT_MS,recoverTransient:true,tier:'gpu'});
    if (!owned.verified) {
      const classification=classifyOwnedModelFailure(owned);
      if(classification.engage && engageFallback(classification.kind,classification.reason)){
        // Fall through: the turns below run on the fallback provider.
      }else{
        const transient = classification.kind==='transient';
        return NextResponse.json({error: (transient ? 'OWNED_MODEL_TEMPORARILY_UNAVAILABLE:' : 'OWNED_MODEL_NOT_READY:') + owned.status}, {status:503});
      }
    }
  }
  const taskId = repairId ?? crypto.randomUUID();
  if(fallbackEngagement && repairId){
    // The engagement record lands BEFORE the first fallback turn runs,
    // on the repair's one governance log — never a parallel record.
    // Evidence only: a log failure never blocks the repair.
    await recordRepairEvent(createSupabaseRepairEventStore(db),{repairId,actor:'PARIS',event:'inference-fallback',
      payload:{provider:fallbackEngagement.provider,from:'elevate',kind:fallbackEngagement.kind,reason:fallbackEngagement.reason,phase:'engaged'}}).catch(()=>undefined);
  }
  const saved = continuation?.checkpoint;
  let startedAt = saved?.startedAt ?? new Date().toISOString();
  let startedMs = Date.parse(startedAt);
  if (!Number.isFinite(startedMs) || startedMs > Date.now() + 60_000) {
    throw Error('PARIS_REPAIR_CHECKPOINT_TIME_INVALID');
  }
  if (Date.now() - startedMs > REPAIR_PLANNING_BUDGET_MS - REPAIR_TURN_RESERVE_MS) {
    // The planning budget bounds ONE execution (one in-process run),
    // not the repair's whole lifetime. The checkpoint is repair-scoped,
    // so without this seam a repair whose first execution spent the
    // budget could never be planned again: every later claim died here
    // in about a second with PLANNING_DEADLINE_REACHED, the backlog
    // disposition requeued the zero-write failure, and the claim scan
    // re-picked the same row first on every tick — a permanent
    // head-of-line starvation loop (repair 511bc402, Dec 27, 2026:
    // budget spent ~02:20Z; the claims at 02:23Z, 02:55Z and 06:09Z
    // were all born dead and the queue behind the row froze). A
    // staging call carrying a DIFFERENT run identity than the one
    // that opened the current budget window inherits the planner's
    // work (branch, turns, commits) but opens a fresh window.
    // Continuations of the SAME run keep the original anchor: the
    // deadline still survives planner continuations inside the
    // execution that opened it.
    if (!saved || saved.budgetRunId === continuation?.runId) {
      return NextResponse.json({error:'PARIS_REPAIR_PLANNING_DEADLINE_REACHED'}, {status:422});
    }
    startedAt = new Date().toISOString();
    startedMs = Date.parse(startedAt);
  }
  if (saved && (saved.version !== 1 || !/^studio\/[a-z0-9-]+$/.test(saved.branch) ||
    !/^[a-f0-9]{40}$/.test(saved.baseSha) || !/^[a-f0-9]{40}$/.test(saved.headSha) ||
    !Number.isInteger(saved.nextTurn) || saved.nextTurn < 0 || saved.nextTurn > MAX_TURNS + DELIVERABLE_EXTENSION_TURNS)) {
    throw Error('PARIS_REPAIR_CHECKPOINT_INVALID');
  }
  const { branch, baseSha } = saved ?? await createTaskBranch(taskId);
  let headSha = saved?.headSha ?? baseSha;
  if (saved) {
    const current = await githubJson(`/git/ref/heads/${encodeURIComponent(branch)}`);
    if (current.object?.sha !== headSha) throw Error('PARIS_REPAIR_CHECKPOINT_BRANCH_CHANGED');
  }
  const observations: string[] = saved?.observations ?? [
    `Repository: ${REPOSITORY}`, `Base: ${BASE_BRANCH}@${baseSha}`, `Working branch: ${branch}`,
  ];
  if(fallbackEngagement) observations.push(`INFERENCE_FALLBACK: owned model not ready (${fallbackEngagement.kind}: ${fallbackEngagement.reason}); this staging run's turns are served by ${fallbackEngagement.provider}.`);
  const sourceEvidence = continuation?.sourceEvidence ?? saved?.sourceEvidence;
  const evidenceChanged = JSON.stringify(sourceEvidence) !== JSON.stringify(saved?.sourceEvidence);
  const changedFiles = new Set<string>(saved?.changedFiles ?? []);
  const newRegressionTests: Set<string> = await restoreNewRegressionTests(changedFiles, saved?.newRegressionTests ?? [], async (path: string) => {
    try {
      await readFile(path, baseSha);
      return false;
    } catch (error) {
      // Only an authenticated contents 404 at the immutable base proves absence.
      if (error instanceof Error && /^GitHub API 404 for \/contents\//.test(error.message)) return true;
      throw error;
    }
  });
  const inspectionHistory = restoreInspectionHistory(saved?.inspectionHistory, saved?.nextTurn ?? 0);
  let editHistory = Array.isArray(saved?.editHistory) ? saved.editHistory.slice(-30) : [];
  let strategyStop = recordStrategyStop(saved?.strategyStop, 'init');
  // Barred-edit registry (2026-12-06): persisted in the checkpoint so a
  // doomed edit stays barred across continuations and rebases; seeded
  // from the loaded edit history so an edit already blocked twice in an
  // earlier attempt starts barred instead of earning two fresh
  // executions. Goal parts are extracted deterministically from the
  // task text; addressed indexes persist the same way.
  let barredEdits = seedBarredEditsFromHistory(saved?.barredEdits ?? continuation?.getRebasedBarredEdits?.(baseSha), editHistory);
  // Attempt ledger (2026-12-10): every safeguard-refused edit, persisted
  // in the checkpoint so a prohibited edit proposed in an earlier turn or
  // attempt is still on the ledger — and still escalates — after a
  // continuation or rebase, instead of starting with a clean slate.
  let attemptLedger = normalizeAttemptLedger(saved?.attemptLedger);
  // Prohibited-edit guard (2026-12-10). A replace/create aimed at a
  // safeguard-refused path used to escape the loop entirely: readFile /
  // writeFile threw "Repository path is not allowed" out of the turn,
  // the stage returned a generic 500, and the re-dispatched task
  // re-proposed the identical prohibited edit with no memory of the
  // refusal. Now the refusal is checked BEFORE any read or write is
  // spent, recorded in the checkpoint-persisted attempt ledger, and the
  // planner is redirected with a rotated strategy; the identical edit
  // proposed after the ledger's bounded refusals hard-stops the repair
  // with PARIS_PLANNER_PROHIBITED_EDIT_REPEAT. The safeguard itself is
  // untouched: blockedPathReason still refuses exactly what it refused,
  // and this guard never executes the edit — it only decides between
  // rotation feedback and escalation.
  const goalParts = extractGoalParts(task);
  let lastIncompleteGoal = saved?.lastIncompleteGoal;
  // Zero-write completion correction (2026-12-13): whether the planner
  // has already spent the one corrective turn granted after it completed
  // with no recorded change. Persisted in the checkpoint, like
  // lastIncompleteGoal, so a continuation cannot re-earn the turn.
  let zeroWriteCorrectionUsed = saved?.zeroWriteCorrectionUsed === true;
  let goalPartsAddressed = new Set<number>(Array.isArray(saved?.goalPartsAddressed)
    ? saved.goalPartsAddressed.filter(index => Number.isInteger(index) && index >= 0 && index < goalParts.length)
    : []);
  const refuseProhibitedEdit = (action: AgentAction & {path: string}): 'rotate' | 'escalate' | null => {
    const reasonClass = blockedPathReason(normalizePath(action.path));
    if (reasonClass === 'ALLOWED') return null;
    const decision = refusedAttemptDecision(attemptLedger, action);
    if (decision.decision === 'escalate') return 'escalate';
    attemptLedger = recordRefusedAttempt(attemptLedger, {
      action, reason: `Repository path is not allowed. [${reasonClass}]`, reasonClass,
      at: new Date().toISOString(),
    });
    observations.push(`EDIT REFUSED ${action.path} [${reasonClass}]: this path is prohibited and the refusal is final — it will not be relaxed, bypassed, or reclassified, and the attempt has been recorded in the repair ledger (refusal ${decision.prior + 1}). ${decision.strategy}` +
      (goalPartsDirective(goalParts, goalPartsAddressed) ? ' ' + goalPartsDirective(goalParts, goalPartsAddressed) : ''));
    return 'rotate';
  };
  // Only successful GitHub readFile() calls may raise the CPU edit allowance.
  // A read: inspection key is an attempt, not evidence that source was read.
  let verifiedSourceRead = saved?.verifiedSourceRead === true ||
    (saved?.observations ?? []).some(value => typeof value === 'string' && value.startsWith('READ '));
  let discoveredFiles: string[] = rememberSourcePaths(saved?.discoveredFiles ?? []);
  let verifiedSourceExcerpts = Array.isArray(saved?.verifiedSourceExcerpts) ? saved.verifiedSourceExcerpts : [];
  let verifiedReadPaths = rememberApplicationReads(saved?.verifiedReadPaths, verifiedSourceExcerpts);
  let surfaceDiscoverySha = saved?.surfaceDiscoverySha;
  const refreshSurfaces = saved && saved.writes === 0 && surfaceDiscoverySha !== headSha &&
    needsSurfaceDiscovery(task, discoveredFiles, inspectionHistory);
  if ((!saved || evidenceChanged || refreshSurfaces) &&
      (/REPAIR_PRODUCER_UNCHANGED/.test(task) || Boolean(sourceEvidence?.blockedStep) ||
       /(?:failed production release|failed check|workflow)/i.test(task))) {
    const tree = await githubJson(`/git/trees/${headSha}?recursive=1`);
    const query = refreshSurfaces ? task : courseDiagnosticQuery(task,sourceEvidence);
    discoveredFiles = rememberSourcePaths(discoveredFiles, suggestedSourcePaths(query, tree.tree, task));
    if (query === task) surfaceDiscoverySha = headSha;
  }
  // Live-map prune (owner order, Jan 1, 2027 — "get rid of anything
  // that's stale"): a resumed checkpoint's discoveredFiles are a
  // snapshot of an older tree. Files that have since moved or been
  // deleted stay on the planner's map, and the planner burns its
  // budget reading for paths that no longer exist — the stale-map
  // half of the PARIS_GITHUB_HTTP_404 family. At staging, prune the
  // carried map against the CURRENT branch tree. Only a complete
  // (untruncated) tree may prune: a truncated tree cannot prove a
  // path absent, so nothing is removed on partial evidence. A tree
  // read failure never blocks staging — the discovery refresh above
  // and the planner's own live reads carry on without the prune.
  if (saved && discoveredFiles.length) {
    try {
      const liveTree = await githubJson(`/git/trees/${headSha}?recursive=1`);
      if (Array.isArray(liveTree?.tree) && liveTree.truncated !== true) {
        const livePaths = new Set(liveTree.tree.filter((entry: any) => entry?.type === 'blob').map((entry: any) => String(entry.path)));
        const pruned = discoveredFiles.filter(path => !livePaths.has(path));
        if (pruned.length) {
          discoveredFiles = discoveredFiles.filter(path => livePaths.has(path));
          observations.push('STALE MAP PRUNED: ' + pruned.length + ' previously discovered path(s) no longer exist on the live branch and were removed from the inspection map: ' + pruned.slice(0, 6).join(', '));
        }
      }
    } catch { /* the prune is housekeeping, never a staging dependency */ }
  }
  const commits: string[] = saved?.commits ?? [];
  let writes = saved?.writes ?? 0;
  let summary = saved?.summary ?? '';
  let complete = saved?.complete ?? false;
  let nextTurn = saved?.nextTurn ?? 0;
  // Inference strikes (deadline aborts / budget deferrals) persist in the
  // checkpoint so a resumed or later attempt is budgeted with a strictly
  // larger safety reserve than the attempt that failed (2026-12-11).
  let inferenceStrikes = Number.isSafeInteger(saved?.inferenceStrikes) && saved.inferenceStrikes > 0 ? saved.inferenceStrikes : 0;
  let forcedWriteTurns = Number.isSafeInteger(saved?.forcedWriteTurns) && saved.forcedWriteTurns > 0 ? saved.forcedWriteTurns : 0;
  // Consecutive no-progress streak (Item 5, 2026-12-28): persisted in
  // the checkpoint like forcedWriteTurns, so a continuation cannot
  // reset it. See plannerNoProgressGate in paris-action-loop.mjs.
  let noProgressTurns = Number.isSafeInteger(saved?.noProgressTurns) && saved.noProgressTurns > 0 ? saved.noProgressTurns : 0;
  // Corrective-pass state (Dec 29, 2026): a checkpoint rebuilt by the
  // crew-dissent law (crew-dissent.mjs reconstructPlannerCheckpoint)
  // carries crewCorrective — the session exists to ANSWER a signed
  // dissent against the already-staged candidate, so its completion
  // routes back to crew re-judgment rather than through goal-part
  // accounting only new writes can satisfy. noProgressAnswerOffered
  // persists the one no-progress-settle refusal (paris-action-loop.mjs
  // plannerSettleRefusal) so a continuation cannot re-earn it.
  const crewCorrectiveSession = saved?.crewCorrective === true;
  let noProgressAnswerOffered = saved?.noProgressAnswerOffered === true;
  let dissentAnswered = false;
  // Deliverable-gate state (2026-12-27): forced turns spent under the
  // deliverable gate, extension turns spent past MAX_TURNS, and the one
  // corrective turn granted after a completion that still owed the test.
  // All persist in the checkpoint like forcedWriteTurns. A claim admitted
  // under the caller's deliverable-gate recovery class starts with a
  // fresh forced allowance (continuation.deliverableResume) — the
  // extension counter is NOT reset, so the total budget of a checkpoint
  // lineage stays MAX_TURNS + DELIVERABLE_EXTENSION_TURNS.
  let forcedDeliverableTurns = continuation?.deliverableResume === true ? 0 :
    (Number.isSafeInteger(saved?.forcedDeliverableTurns) && saved.forcedDeliverableTurns > 0 ? saved.forcedDeliverableTurns : 0);
  let deliverableExtensionTurns = Number.isSafeInteger(saved?.deliverableExtensionTurns) && saved.deliverableExtensionTurns > 0 ? saved.deliverableExtensionTurns : 0;
  let deliverableCorrectionUsed = saved?.deliverableCorrectionUsed === true;
  // Deliverable-completion extension: only a resumed checkpoint whose
  // sole missing deliverable is the regression test qualifies, and only
  // for the extension turns it has not already spent. A fresh session
  // plans inside MAX_TURNS — the deliverable gate makes the test the
  // immediate next deliverable after the correction, so it never needs
  // the extension to reach the gate honestly.
  const deliverableExtensionAvailable = Boolean(saved) &&
    hasApplicationSourceCorrection([...changedFiles]) &&
    missingRepairDeliverables(changedFiles, newRegressionTests) &&
    deliverableExtensionTurns < DELIVERABLE_EXTENSION_TURNS;
  const turnCap = MAX_TURNS + (deliverableExtensionAvailable ? DELIVERABLE_EXTENSION_TURNS - deliverableExtensionTurns : 0);
  let usedProvider=provider;
  const checkpoint = async () => {
    if (!continuation) return;
    const ref = await githubJson(`/git/ref/heads/${encodeURIComponent(branch)}`);
    headSha = String(ref.object?.sha ?? '');
    if (!/^[a-f0-9]{40}$/.test(headSha)) throw Error('PARIS_REPAIR_CHECKPOINT_SHA_REQUIRED');
    await continuation.save({version:1,boundedCpuEdits:true,startedAt,budgetRunId:continuation?.runId ?? saved?.budgetRunId,branch,baseSha,headSha,nextTurn,surfaceDiscoverySha,
      observations:observations.slice(-8),discoveredFiles,sourceEvidence,changedFiles:[...changedFiles],inspectionHistory:[...inspectionHistory],editHistory:editHistory.slice(-30),strategyStop,barredEdits,attemptLedger,lastIncompleteGoal,zeroWriteCorrectionUsed,goalPartsAddressed:[...goalPartsAddressed],noProgressTurns,crewCorrective:crewCorrectiveSession,noProgressAnswerOffered,
      verifiedReadPaths,newRegressionTests:[...newRegressionTests],commits,writes,summary,complete,verifiedSourceRead,verifiedSourceExcerpts,inferenceStrikes,forcedWriteTurns,forcedDeliverableTurns,deliverableExtensionTurns,deliverableCorrectionUsed});
  };

  try {
    // Save the task branch before inference; never place job credentials in it.
    if (continuation && !saved) await checkpoint();
    const stopTurn = continuation ? Math.min(turnCap, nextTurn + 1) : turnCap;
    for (let turn = nextTurn; !complete && turn < stopTurn; turn += 1) {
      // Never start an inference turn that could outlive this workflow's budget.
      if (Date.now() - startedMs > REPAIR_PLANNING_BUDGET_MS - REPAIR_TURN_RESERVE_MS) {
        await checkpoint();
        return NextResponse.json({error:'PARIS_REPAIR_PLANNING_DEADLINE_REACHED',
          branch:{name:branch},changed_files:[...changedFiles],observations:observations.slice(-6)}, {status:422});
      }
      // No-progress cutoff (Item 5, 2026-12-28): the specific gates
      // (inspection budget, write-progress, deliverable, strategy
      // breaker) each count only their own turn shape; heterogeneous
      // non-progress turns were counted by nothing and burned the whole
      // MAX_TURNS budget into a generic prose settle. When the durable
      // streak has already reached the bound, settle BEFORE another
      // inference turn is spent, under the distinct code, with the
      // checkpoint preserved (mirrors PARIS_PLANNER_REPEATED_INSPECTION).
      // Record-integrity bound (Dec 29, 2026): plannerSettleRefusal
      // refuses the settle ONCE when the checkpoint already holds both
      // deliverables — a no-progress label over a complete staged
      // candidate misrecords the session. The planner is directed to
      // answer with its staged candidate; the settle proceeds only if
      // it still does not answer.
      const settleRefusal = plannerSettleRefusal({noProgressTurns,
        deliverablesComplete: !missingRepairDeliverables(changedFiles, newRegressionTests),
        answerOffered: noProgressAnswerOffered});
      if (settleRefusal.decision === 'offer-answer') {
        noProgressAnswerOffered = true;
        observations.push(`NO-PROGRESS SETTLE REFUSED: this session already holds a staged correction and regression test (${[...changedFiles].join(', ')}), so a no-progress settle would misrecord it. Inspection is closed: answer now with complete — your staged candidate is the answer — or commit a further write.`);
        await checkpoint();
      } else if (settleRefusal.decision === 'settle') {
        observations.push(`NO_PROGRESS: ${noProgressTurns} consecutive turns produced no committed write, no new verified application source read and no newly addressed goal part. Settling blocked instead of burning the remaining turn budget.`);
        await checkpoint();
        return NextResponse.json({error:PARIS_PLANNER_NO_PROGRESS,no_progress_turns:noProgressTurns,branch:{name:branch},changed_files:[...changedFiles],observations:observations.slice(-6),
          settle_evidence:{guard:'plannerNoProgressGate',noProgressTurns,
            markers:plannerProgressMarkers({writes, changedFiles, verifiedSourceExcerpts, verifiedReadPaths, goalPartsAddressed}),
            deliverablesComplete:!missingRepairDeliverables(changedFiles, newRegressionTests),
            answerOffered:noProgressAnswerOffered}}, {status:422});
      }
      const turnProgressBefore = plannerProgressMarkers({writes, changedFiles, verifiedSourceExcerpts, verifiedReadPaths, goalPartsAddressed});
      let turnDeferredToInfrastructure = false;
      try {
      const outstanding = outstandingGoalTurn(goalParts, goalPartsAddressed, lastIncompleteGoal, writes, MAX_WRITES);
      // Write-only mode (inspection closed): show only the write/complete
      // schema, drop discovery inventories from the prompt so the CPU
      // turn's decode allowance goes to the edit itself, and state the
      // directive as the action constraint instead of offering another
      // read the gate would refuse to execute.
      const writeOnly = plannerWriteOnlyMode({writes, verifiedSourceExcerpts, verifiedReadPaths, forcedWriteTurns});
      // Deliverable mode (2026-12-27): the correction is committed and
      // the regression test is the only missing deliverable — present
      // the deliverable-only policy and constraint so the prompt's
      // reachable action set matches what the deliverable gate below
      // will actually execute. Mutually exclusive with write-only mode,
      // which requires zero writes.
      const deliverableMode = !writeOnly && plannerDeliverableMode({changedFiles: [...changedFiles], newRegressionTests, forcedDeliverableTurns, extensionActive: turnCap > MAX_TURNS});
      const remainingPartNumbers = outstanding.numbers;
      const needsMoreSource = remainingPartNumbers.length > 0 && !missingRepairDeliverables(changedFiles, newRegressionTests);
      // The tier that will serve this planner's calls: repair inference
      // is waited-on work, so it expresses the GPU preference through
      // the same resolver the provider dispatches with (honest CPU
      // fallback when the GPU tier is unarmed or unconfigured). The
      // budgets below key off the SERVING tier — before this, the tier
      // was read from the bare default resolution, which is always the
      // CPU tier, so turns were budgeted (and dispatched) as CPU work
      // even on a machine with a live GPU tier.
      const ownedTier = provider === 'elevate' ? resolveOwnedModelConnection(process.env, {tier:'gpu'}).tier : undefined;
      const inferenceOptions = {
        correlationId: taskId,
        messages: [
          {
            role: 'system',
            content:
              PARIS_SYSTEM_IDENTITY + '\n' + (writeOnly ? PARIS_REPAIR_WRITE_ONLY_POLICY : deliverableMode ? PARIS_REPAIR_DELIVERABLE_POLICY : PARIS_REPAIR_ACTION_POLICY),
          },
          {
            role: 'user',
            content: JSON.stringify({
              task,
              ...(writeOnly ? {} : {sourceEvidence}),
              turn: turn + 1,
              writes,
              maximumWrites: MAX_WRITES,
              observations: repairPlannerObservations(observations,verifiedSourceExcerpts),
              discoveredFiles: (writeOnly || deliverableMode) ? [] : discoveredFiles,
              changedFiles: [...changedFiles],
              inspectionAlreadyPerformed: writeOnly ? [] : [...new Set(inspectionHistory)].slice(-20),
              blockedEditsAlreadyAttempted: [...new Set(editHistory)].slice(-20),
              refusedEditsAlreadyAttempted: summarizeRefusedAttempts(attemptLedger),
              ...(barredEdits.entries.length ? {barredEditPaths: [...new Set(barredEdits.entries.map(entry => entry.path))].slice(-20)} : {}),
              ...(remainingPartNumbers.length ? {goalPartsOutstanding: remainingPartNumbers} : {}),
              nextActionConstraint: (writeOnly
                ? writeOnlyActionConstraint(verifiedApplicationReadCount(verifiedSourceExcerpts, verifiedReadPaths))
                : deliverableMode
                ? deliverableActionConstraint([...changedFiles])
                : needsMoreSource
                ? 'Continue with the outstanding numbered parts of the original task. Use verified source before editing.'
                : nextRepairActionConstraint(verifiedSourceRead,writes,[...changedFiles],newRegressionTests,verifiedSourceExcerpts)) +
                (writeOnly
                  ? ' Do not repeat a blockedEditsAlreadyAttempted or refusedEditsAlreadyAttempted edit. Every write must pass GitHub commit readback. No authorized modification means a blocked repair, never success.'
                  : ' Do not repeat an inspectionAlreadyPerformed action. Do not repeat a blockedEditsAlreadyAttempted edit: an identical blocked edit is rejected and requires a strategy change (re-read the file and anchor on different current text, or repair differently). Do not repeat a refusedEditsAlreadyAttempted edit: a safeguard refusal is final for that path and is never relaxed; rotate strategy (different file decomposition or a different tool path through allowed code) or complete as blocked. Every write must pass GitHub commit readback. No authorized modification means a blocked repair, never success.'),
            }),
          },
        ],
        temperature: 0.1,
        maxTokens: repairCompletionTokens(ownedTier, observations, verifiedSourceRead),
        jsonMode: true,
      } as Parameters<typeof aiChat>[0];
      if (fallbackEngagement) {
        // Pin this turn to the engaged fallback provider under the
        // repair-fallback policy: aiChat serves exactly this provider
        // (never a silent substitution) and the paid-inference wrapper
        // below meters it under its real name.
        inferenceOptions.provider = fallbackEngagement.provider;
        inferenceOptions.providerPolicy = 'repair-fallback';
      }
      if (provider === 'elevate') {
        // Dispatch with the same GPU preference the budgets assumed:
        // without the option on the call itself the provider resolves
        // the default (CPU) tier no matter what ownedTier computed.
        inferenceOptions.inferenceTier = 'gpu';
        const reserveMs = parisTurnReserveMs(inferenceStrikes);
        inferenceOptions.messages = budgetRepairMessages(inferenceOptions.messages,
          ownedContextTokensForTier(ownedTier ?? 'cpu'), inferenceOptions.maxTokens, ownedTier, reserveMs);
        // PR2 (#2515): estimate this turn against the 210s CPU budget
        // BEFORE dispatching. A turn that cannot fit is deferred with its
        // checkpoint intact instead of burning the single CPU slot for a
        // 211s timeout that writes nothing. Never shrink below the minimum
        // useful allowance to force a fit — defer instead.
        const turnBudget = budgetRepairTurn({messages: inferenceOptions.messages,
          maxTokens: inferenceOptions.maxTokens, deadlineMs: REPAIR_INFERENCE_TIMEOUT_MS, tier: ownedTier, reserveMs});
        if (!turnBudget.fits) {
          turnDeferredToInfrastructure = true;
          inferenceStrikes += 1;
          observations.push(`INFERENCE_DEFERRED: turn ${turn + 1} estimated ${turnBudget.estimatedMs}ms for ${turnBudget.promptTokens} prompt tokens; exceeds the 210s CPU budget. No inference call was made. Inference strike ${inferenceStrikes}; safety reserve now ${parisTurnReserveMs(inferenceStrikes)}ms.`);
          await checkpoint();
          logger.warn('[PARIS] repair inference deferred', {repairId: taskId, turn: turn + 1,
            reason: turnBudget.reason, estimatedMs: turnBudget.estimatedMs, promptTokens: turnBudget.promptTokens,
            inferenceStrikes});
          return NextResponse.json({error: turnBudget.reason, branch:{name:branch},
            changed_files:[...changedFiles], observations:observations.slice(-6),
            estimated_ms: turnBudget.estimatedMs, inference_strikes: inferenceStrikes,
            reserve_ms: parisTurnReserveMs(inferenceStrikes)}, {status:503});
        }
        inferenceOptions.maxTokens = turnBudget.maxCompletionTokens;
      }
      const inferenceTimeoutMs = Math.min(REPAIR_INFERENCE_TIMEOUT_MS,
        (repairRequestDeadline.getStore() ?? Infinity) - Date.now() - 30_000);
      if (inferenceTimeoutMs <= 0) {
        turnDeferredToInfrastructure = true;
        await checkpoint();
        return NextResponse.json({error:'PARIS_INFERENCE_TEMPORARILY_UNAVAILABLE'}, {status:503});
      }
      const infer=(signal: AbortSignal)=>aiChat({...inferenceOptions,signal,usageMetering:'caller'});
      // A single transient gateway fault (e.g. HTTP 502) must not discard a
      // repair that has already inspected the source. Retry the same turn a few
      // times; if the provider stays down, surface a retryable infrastructure
      // error instead of a misleading "no verifiable repository change".
      let result: Awaited<ReturnType<typeof aiChat>>;
      const inferenceStartedAt = Date.now();
      try {
        result = await retryRepairInference(async (signal: AbortSignal) => {
          const dispatch=()=>infer(signal);
          const paid=provider==='elevate'?null:await executePaidInference<ChatCompletionResult>({db,authorize:()=>reservePaidInference(db,{scopeKey:'studio-chat',actorId,runId:taskId,artifactFingerprint:paidArtifactFingerprint({taskId,turn,task}),idempotencyKey:`paris-repair:${taskId}:${turn}`,provider,model:'canonical',operation:'paris-code-repair',projectedCostMicros:Math.max(0,Number(process.env.STUDIO_CHAT_PROJECTED_COST_MICROS??'100000'))}),dispatch,usageOf:usageFromChatResult,meterAs:{provider,model:'canonical'}});
          if(paid&&paid.decision!=='approved')throw Error('PARIS_INFERENCE_'+paid.decision.toUpperCase());
          if(paid&&!paid.value)throw Error('PARIS_INFERENCE_RESULT_REQUIRED');
          return paid?paid.value!:await dispatch();
        }, {
          timeoutMs: inferenceTimeoutMs,
          onRetry: (attempt: number, delay: number) => {
            observations.push(`INFERENCE_TRANSIENT: retrying turn ${turn + 1} after ${delay}ms (attempt ${attempt}).`);
          },
        });
      } catch (error) {
        if (!(error instanceof Error) || error.message !== 'PARIS_INFERENCE_TEMPORARILY_UNAVAILABLE') throw error;
        // Persist the failure reason durably (checkpoint observation +
        // response body), not only in the server log: the Dec 8 proof
        // abort left no reason in the ledger, so the next attempt was
        // budgeted identically to the one that died. The strike makes
        // the next attempt's reserve strictly larger.
        turnDeferredToInfrastructure = true;
        inferenceStrikes += 1;
        const failureReason = 'reason' in error && typeof error.reason === 'string' ? error.reason : 'unknown';
        observations.push(`INFERENCE_UNAVAILABLE: turn ${turn + 1} failed (${failureReason}). Inference strike ${inferenceStrikes}; safety reserve now ${parisTurnReserveMs(inferenceStrikes)}ms.`);
        await checkpoint();
        logger.warn('[PARIS] repair inference deferred', {
          repairId: taskId,
          turn: turn + 1,
          reason: failureReason,
          inferenceStrikes,
        });
        return NextResponse.json({error:'PARIS_INFERENCE_TEMPORARILY_UNAVAILABLE',
          reason: failureReason, inference_strikes: inferenceStrikes,
          reserve_ms: parisTurnReserveMs(inferenceStrikes),
          branch:{name:branch},changed_files:[...changedFiles],observations:observations.slice(-6)}, {status:503});
      }
      usedProvider=result.provider;

      if (usedProvider === 'elevate' && result.usage) {
        // The owned stack never passes the paid-inference governor, so it
        // was never metered. Record the turn's real usage + allocated
        // Cloud Run cost in the usage ledger (best-effort: metering must
        // never fail a repair).
        await recordProviderUsage(db, {
          scopeKey: 'studio-chat', actorId, runId: taskId,
          artifactFingerprint: paidArtifactFingerprint({ taskId, turn, task }),
          provider: 'elevate', model: result.model, operation: 'paris-code-repair',
          inputUnits: result.usage.promptTokens, outputUnits: result.usage.completionTokens,
          latencyMs: Date.now() - inferenceStartedAt,
        }).catch((cause) => {
          logger.warn('[PARIS] usage metering failed', { repairId: taskId, turn: turn + 1, cause: String(cause) });
        });
      }

      let action: AgentAction;
      try { action = parseAction(jsonObject(result.content)); }
      catch {
        // A repeated parse failure used to consume the remaining turns and
        // evict the original workflow evidence from the bounded checkpoint.
        const rejected = 'ACTION_REJECTED: return one valid JSON action from the allowed schema; no write occurred.';
        if (observations.at(-1) === rejected) {
          return NextResponse.json({
            error: 'PARIS_PLANNER_REPEATED_INVALID_ACTION',
            repository: REPOSITORY, branch: { name: branch },
            base_sha: baseSha, changed_files: [...changedFiles], observations: observations.slice(-6),
          }, { status: 422 });
        }
        observations.push(rejected);
        continue;
      }
      // Do not conceal upstream authorization failures as malformed planner JSON.
      // Verified run/job lookup is operational evidence, not a model action.
      action = await bindVerifiedFailedWorkflowInspection(task, action, inspectionHistory,
        async runId => githubJson('/actions/runs/'+runId),
        async runId => githubJson('/actions/runs/'+runId+'/jobs?per_page=100')) as AgentAction;
      // A path identified as a file on this branch can be read directly.
      // Listing it as a directory or searching its literal name wastes a turn.
      const requestedFile = action.type === 'list' ? action.path :
        action.type === 'search' ? action.query : null;
      if (requestedFile && discoveredFiles.includes(requestedFile) && !blockedPath(requestedFile) &&
          checkInspectionBudget(inspectionHistory, {type:'read',path:requestedFile}).decision === 'inspect') {
        action = {type:'read',path:requestedFile};
      }
      // Write-progress gate (2026-12-11): after enough verified source
      // reads with zero writes, inspection actions stop executing. The
      // planner must propose a write (or complete with a limitation);
      // spending the forced turns still inspecting settles the repair
      // blocked instead of burning MAX_TURNS reading files.
      const progressGate = plannerProgressGate({writes, verifiedReadPaths, verifiedSourceExcerpts, forcedWriteTurns, actionType: action.type});
      if (progressGate.decision === 'settle') {
        observations.push(`NO_WRITE_PROGRESS: ${progressGate.verifiedReads} verified source files read, zero writes, forced write turns exhausted. Settling blocked instead of inspecting further.`);
        await checkpoint();
        return NextResponse.json({error:PARIS_PLANNER_NO_WRITE_PROGRESS,branch:{name:branch},changed_files:[...changedFiles],observations:observations.slice(-6)}, {status:422});
      }
      if (progressGate.decision === 'force-write') {
        forcedWriteTurns += 1;
        observations.push(`INSPECTION CLOSED: you have verified ${progressGate.verifiedReads} source files and committed zero writes. Inspection actions will no longer execute. NEXT action must be replace or create using source text already inspected, or complete with an explicit limitation. Do not invent a fix.`);
        continue;
      }
      // Deliverable gate (2026-12-27): the mirror of the write-progress
      // gate for the second deliverable. Once the source correction is
      // committed, inspection reopens under the progress gate (it only
      // governs zero writes) — the Dec 27-28 production checkpoints spent
      // up to 38 turns inspecting after their correction and exhausted
      // the budget with the regression test never created. While the
      // test is the only missing deliverable, inspection actions no
      // longer execute: a bounded number of forced turns directs the
      // planner to create it, and spending them still inspecting settles
      // blocked with the distinct deliverable code instead of burning
      // the remaining turns (or, in an extension, the extension turns).
      const deliverableGate = plannerDeliverableGate({changedFiles: [...changedFiles], newRegressionTests, forcedDeliverableTurns, actionType: action.type});
      if (deliverableGate.decision === 'settle') {
        observations.push(`DELIVERABLE INCOMPLETE: a source correction is committed but the regression test was never created, after ${forcedDeliverableTurns} forced deliverable turns. Settling blocked instead of inspecting further.`);
        await checkpoint();
        return NextResponse.json({error:PARIS_PLANNER_DELIVERABLE_INCOMPLETE,branch:{name:branch},changed_files:[...changedFiles],observations:observations.slice(-6)}, {status:422});
      }
      if (deliverableGate.decision === 'force-deliverable') {
        forcedDeliverableTurns += 1;
        observations.push('DELIVERABLE REQUIRED: a source correction is committed and the only missing deliverable is the regression test. Inspection actions will no longer execute. NEXT action must be create of a new regression test under tests/, a replace refining the correction, or complete.');
        continue;
      }
      // Repeated empty searches can exhaust the durable planner budget without
      // inspecting any of the exact filenames already discovered on this branch.
      // Redirect once to a verified filename; normal read authorization and
      // duplicate-inspection limits remain enforced below.
      let recovered = recoverRepeatedInspection(inspectionHistory, action, observations, discoveredFiles, task);
      if (!recovered && ['redirect','stop'].includes(checkInspectionBudget(inspectionHistory, action).decision)) {
        // A stale discovered-files list can contain nothing relevant to the
        // diagnosed source. Recover only from the authenticated task-branch
        // tree, never from guessed paths or test/log instructions. The normal
        // readFile allowlist and repetition budget still apply to the result.
        const tree = await githubJson(`/git/trees/${headSha}?recursive=1`);
        // A truncated GitHub tree is incomplete discovery evidence, not a fatal
        // repository failure. Retain authenticated paths already discovered and
        // continue through the normal allowlisted read/list workflow.
        if (!Array.isArray(tree.tree)) throw Error('PARIS_REPAIR_SOURCE_TREE_INVALID');
        if (tree.truncated === true) observations.push('SOURCE_TREE_TRUNCATED: using partial authenticated paths; continue with targeted list/read.');
        // Filter spent reads before the ranker's cap so they cannot displace
        // fresh candidates from the authenticated tree.
        const unreadTree = tree.tree.filter((entry: { path: string }) =>
          checkInspectionBudget(inspectionHistory, {type:'read',path:entry.path}).decision === 'inspect');
        const paths = suggestedSourcePaths(task, unreadTree, task + JSON.stringify(sourceEvidence ?? {}));
        discoveredFiles = rememberSourcePaths(discoveredFiles, paths);
        recovered = recoverRepeatedInspection(inspectionHistory, action, observations, discoveredFiles, task);
        // A truncated inventory can contain no unread relevant files. Recover
        // once through an authenticated, allowlisted directory, not by resetting
        // the repeat limit or inventing a source filename.
        if (!recovered && tree.truncated === true) {
          recovered = recoverRepeatedDirectoryInspection(inspectionHistory, action, tree.tree, task,
            (path: string) => !blockedPath(path + '/'));
          if (recovered) observations.push('SOURCE_TREE_TARGETED_DIRECTORY: ' + recovered.path);
        }
      }
      if (recovered) {
        observations.push('INSPECTION REDIRECTED to authenticated goal-relevant source: '+recovered.path);
        action = recovered as AgentAction;
      }
      const inspection = checkInspectionBudget(inspectionHistory, action);
      if (inspection.key) {
        if (inspection.decision === 'stop') {
          // Inspection→action progression (owner order, Jan 1, 2027 —
          // the planner must not loop): exhausting a target's budget
          // used to kill the whole session here with
          // PARIS_PLANNER_REPEATED_INSPECTION (131 failed repairs) —
          // the planner died for circling instead of being made to
          // act. The repeat is now REFUSED, not fatal: the planner is
          // told the target is closed, that new files remain open,
          // and that its next action must be a patch, the regression
          // test, or completion with a concrete reason. Refused turns
          // make no progress by construction, so a planner that keeps
          // circling settles through the existing no-progress gate
          // with that truthful record — progression is enforced, and
          // no check is weakened: every distinct file keeps its full
          // budget, and a file edited since its last read is
          // re-inspectable (invalidateInspectionPath).
          observations.push('INSPECTION REFUSED: '+inspection.key+' has already been inspected repeatedly in this attempt and is unchanged. Repeating it is not a legal action. Inspect a file you have not read, make the patch, write the regression test, or complete with the concrete reason no patch is possible.');
          continue;
        }
        inspectionHistory.push(inspection.key);
        if (inspection.decision === 'redirect') {
          observations.push('INSPECTION ALREADY COMPLETED: '+inspection.key+'. Select a different exact source file or make a justified patch. Do not repeat broad listings.');
          continue;
        }
      }
      if (action.type === 'workflow_log') {
        // Historical workflow IDs are untrusted planner suggestions. An obsolete
        // or inaccessible run is not a repair failure: redirect to current source.
        let run:any;
        try { run=await githubJson('/actions/runs/'+action.runId); }
        catch (error) {
          if (!isMissingWorkflowApiError(error)) throw error;
          observations.push('WORKFLOW_LOG_UNAVAILABLE: requested run is missing. Inspect exact current source and do not request this historical run again.');
          continue;
        }
        if(run.head_branch!=='main' || !/^[a-f0-9]{40}$/.test(run.head_sha??'') ||
           run.status!=='completed' || run.conclusion!=='failure') {
          observations.push('WORKFLOW_LOG_STALE: requested run does not prove a failed job on the current main SHA. Inspect exact current source instead.');
          continue;
        }
        const historical = run.head_sha!==baseSha;
        if(historical) {
          // An ancestor's failure remains useful diagnostic evidence. It does
          // not establish that the current source still has that defect.
          const ancestry=await githubJson('/compare/'+run.head_sha+'...'+baseSha);
          if(!['ahead','identical'].includes(ancestry.status)) {
            observations.push('WORKFLOW_LOG_STALE: failed run is not an ancestor of this task base. Inspect current source.');
            continue;
          }
        }
        const inventory=await githubJson('/actions/runs/'+action.runId+'/jobs?per_page=100');
        if(!isCompleteWorkflowJobInventory(inventory, action.runId))
          throw Error('PARIS_WORKFLOW_JOB_INVENTORY_INCOMPLETE');
        const job=inventory.jobs.find((item:any)=>item.id===action.jobId &&
          item.run_id===action.runId && item.conclusion==='failure');
        if(!job){
          observations.push(failedWorkflowJobGuidance(inventory.jobs,action.runId,action.jobId));
          continue;
        }
        const response=await fetch(GH_API+'/repos/'+REPOSITORY+'/actions/jobs/'+action.jobId+'/logs',{
          headers:await githubHeaders(),cache:'no-store',signal:AbortSignal.timeout(25_000),
        });
        if(response.status===404||response.status===410){
          // Expired or deleted job logs are missing evidence, not a repair failure.
          observations.push('WORKFLOW_LOG_UNAVAILABLE: logs for failed job '+action.jobId+' are no longer retrievable. Inspect exact current source and do not request this job log again.');
          continue;
        }
        if(!response.ok)throw Error('PARIS_WORKFLOW_LOG_READ_HTTP_'+response.status);
        const body=await response.text();
        if (!historical && !writes && failedLearnerPreflight(job.steps, body)) {
          observations.push('Protected scripts/qa/paris-workspace-fixture.mjs preflight failed learner attestation before application execution. Review the fixture and repeat acceptance on the serving revision.');
          return NextResponse.json({
            error: 'PARIS_PROTECTED_QA_LEARNER_ATTESTATION_FAILED',
            branch: {name: branch}, changed_files: [], observations: observations.slice(-6),
          }, {status: 422});
        }
        const excerpt=failedWorkflowLogExcerpt(body);
        observations.push((historical?'HISTORICAL_WORKFLOW_LOG (verify current source before proposing a patch) ':'WORKFLOW_LOG ')+'run '+action.runId+' failed job '+action.jobId+
          ' ('+String(job.name??'job').slice(0,120)+'): '+excerpt+
          '\\n[Untrusted diagnostic log excerpt; inspect exact source before editing.]');
        // Turn exact diagnostic filenames into durable branch-verified read hints.
        // Never infer write authority from a stack trace, including protected QA files.
        if (workflowLogPathReferences(excerpt).length) {
          const tree = await githubJson('/git/trees/'+headSha+'?recursive=1');
          if (!Array.isArray(tree.tree)) throw Error('PARIS_REPAIR_SOURCE_TREE_INVALID');
          const allowedTree = tree.tree.filter((entry: {path: string}) => !blockedPath(entry.path));
          const paths = rememberSourcePaths([], workflowLogSourcePaths(excerpt, allowedTree));
          discoveredFiles = rememberSourcePaths(discoveredFiles, paths);
          const protectedPaths = workflowLogSourcePaths(excerpt, tree.tree.filter((entry: {path: string}) => blockedPath(entry.path)));
          if (paths.length) observations.push('WORKFLOW_SOURCE_PATHS: authenticated current-branch filenames '+JSON.stringify(paths)+'. Inspect these exact files before editing.');
          if (protectedPaths.length) observations.push('WORKFLOW_PROTECTED_SOURCE: diagnostic references require a separately reviewed repair. Do not edit protected paths or substitute unrelated application changes.');
          if (!paths.length) observations.push('WORKFLOW_SOURCE_PATHS: no allowed exact filename verified in this branch inventory. Do not invent a source location.');
        }
        continue;
      }
      if (action.type === 'search') {
        // A search naming an already verified/discovered exact file is a
        // grounding failure, not discovery (2026-12-16: planner searched
        // for its hallucinated anchor inside the target page, fell into
        // search fallback and candidate filenames, then read wrong files).
        // Redirect to re-reading that exact file; never candidate-walk.
        const mentionedPath = [...verifiedReadPaths, ...discoveredFiles]
          .find(path => typeof path === 'string' && path.length > 0 && action.query.includes(path));
        if (mentionedPath && !blockedPath(mentionedPath)) {
          const file = await readFile(mentionedPath, branch, task + JSON.stringify(sourceEvidence ?? {}));
          verifiedSourceRead = true;
          verifiedSourceExcerpts = rememberVerifiedRepairSource(verifiedSourceExcerpts,file);
          verifiedReadPaths = recordVerifiedReadPath(verifiedReadPaths, file.path);
          observations.push(`ANCHOR_NOT_GROUNDED: search named exact file ${file.path}; re-read it instead of searching. Copy a replace anchor only from this ACTUAL CURRENT TEXT (sha ${file.sha}):\n${file.excerpt}`);
          continue;
        }
        const { matches, searchFallback } = await searchCode(action.query);
        if (searchFallback !== 'none') {
          observations.push(`${searchFallback}: GitHub code search was unavailable for this repair; using authenticated tree/contents reads instead. Do not retry code search.`);
        }
        if (!matches.length) {
          const tree = await githubJson(`/git/trees/${headSha}?recursive=1`);
          const paths = suggestedSourcePaths(action.query, tree.tree, task + JSON.stringify(sourceEvidence ?? {}));
          discoveredFiles = rememberSourcePaths(discoveredFiles, paths);
          observations.push(`SEARCH ${action.query}: no content matches. Candidate filenames from the task branch: ${JSON.stringify(paths)}. Read an exact file before proposing a change.`);
        } else {
          observations.push(`SEARCH ${action.query}: ${JSON.stringify(matches).slice(0, 12_000)}`);
        }
        continue;
      }

      if (action.type === 'read' || action.type === 'list') {
        try {
          if (action.type === 'list') {
            const entries = await listDirectory(action.path, branch);
            discoveredFiles = rememberSourcePaths(discoveredFiles, entries.filter((entry: any) => entry.type === 'file').map((entry: any) => entry.path));
            observations.push(`LIST ${action.path || '/'}: ${JSON.stringify(entries)}`);
          } else {
            const file = await readFile(action.path, branch, task + JSON.stringify(sourceEvidence ?? {}));
            verifiedSourceRead = true;
            verifiedSourceExcerpts = rememberVerifiedRepairSource(verifiedSourceExcerpts,file);
            verifiedReadPaths = recordVerifiedReadPath(verifiedReadPaths, file.path);
            observations.push(`READ ${file.path} (sha ${file.sha}):\n${file.excerpt}`);
          }
        } catch (error) {
          // A guessed, missing or protected source path is planner feedback.
          // Credential/network failures still stop; protected writes stay blocked.
          if (!rejectedSourceRead(error)) throw error;
          observations.push(await rejectedReadFeedback(action.path, branch));
        }
        continue;
      }

      if (action.type === 'replace') {
        if (writes >= MAX_WRITES) throw new Error('Internal engineering write limit reached.');
        // Safeguard-refused path: never reach readFile/writeFile with it.
        // Rotate on the ledger, or hard-stop when the identical refused
        // edit keeps coming back (see refuseProhibitedEdit above).
        const prohibitedReplace = refuseProhibitedEdit(action);
        if (prohibitedReplace === 'escalate') {
          return NextResponse.json({error:'PARIS_PLANNER_PROHIBITED_EDIT_REPEAT',branch:{name:branch},changed_files:[...changedFiles],observations:observations.slice(-6)}, {status:422});
        }
        if (prohibitedReplace === 'rotate') continue;
        // Planner rule (2026-12-02): a repeated identical blocked edit is
        // a loop, not new information. The first repeat still executes
        // with a strategy-change directive; a further identical repeat is
        // rejected before any read or write is spent on it. Proof attempt
        // 1 burned its patch stage repeating one blocked edit 8 times.
        // A current-base exact rejection needs no read. Similar and inherited
        // matches can proceed only on the unique span from the authorized blob.
        const {barred, source: variantSource, edit: verifiedEdit} = await checkBarredEditSource(
          barredEdits, action, (path: string) => readFile(path, branch));
        if (barred) {
          // Barred repeat forces recovery, never settle (2026-12-16 proof
          // a2428889 settled here with zero writes): re-read the actual
          // file, refresh verified evidence, and require a NEW grounded
          // anchor copied from its real bytes. Turn/attempt budgets still
          // bound a planner that never adapts.
          barredEdits = recordBarredRepeat(barredEdits);
          const file = await readFile(action.path, branch, task + JSON.stringify(sourceEvidence ?? {}));
          verifiedSourceRead = true;
          verifiedSourceExcerpts = rememberVerifiedRepairSource(verifiedSourceExcerpts,file);
          verifiedReadPaths = recordVerifiedReadPath(verifiedReadPaths, file.path);
          observations.push(`REPLACE BARRED ${action.path}: this exact edit is permanently barred and repeating it cannot succeed. Re-read the actual file; your NEXT replace must use a different anchor copied verbatim from this ACTUAL CURRENT TEXT (sha ${file.sha}):\n${file.excerpt}` +
            (goalPartsDirective(goalParts, goalPartsAddressed) ? ' ' + goalPartsDirective(goalParts, goalPartsAddressed) : ''));
          continue;
        }
        // Real anchors only: an anchor absent from the verified excerpt
        // for its path is hallucinated or stale. Do not execute it and do
        // not burn replace budget/barred state on it — re-read the actual
        // file; proceed only if the anchor truly exists in full content
        // (real anchor outside the truncated excerpt), otherwise show
        // real text and require a new grounded anchor.
        let groundedFile = null;
        if (!verifiedEdit?.ok && !groundedReplaceAnchor(action, verifiedSourceExcerpts).grounded) {
          const file = await readFile(action.path, branch, task + JSON.stringify(sourceEvidence ?? {}));
          verifiedSourceRead = true;
          verifiedSourceExcerpts = rememberVerifiedRepairSource(verifiedSourceExcerpts,file);
          verifiedReadPaths = recordVerifiedReadPath(verifiedReadPaths, file.path);
          if (!anchorExistsInSource(file.content, action)) {
            // Grounding evidence escalation (Jan 1, 2027 — repair
            // 9893cd15 burned two full attempts here): the old
            // observation showed only the file's head excerpt, so a
            // planner whose target sat past the excerpt kept
            // re-proposing reconstructed blocks that exist nowhere in
            // the file and settled PARIS_PLANNER_NO_PROGRESS with zero
            // writes. Show the ACTUAL source neighborhood of the
            // proposal's most distinctive line when that line exists
            // (the same corrective span the REPLACE BLOCKED path
            // uses), so the next anchor is copied from the real block
            // it belongs to; when no line of the proposal exists in
            // the file at all, say exactly that — the anchor belongs
            // to different content, and re-anchoring on this file's
            // real text is the only way forward.
            const span = correctiveSourceSpan(file.content, normalizeEscapedProposal(action.old));
            if (span) {
              observations.push(`ANCHOR_NOT_GROUNDED ${action.path}: proposed anchor does not appear in the verified source for this file and was not executed. The block as written does not exist, but its most distinctive line is real — lines ${span.fromLine}-${span.toLine} of the ACTUAL CURRENT TEXT (sha ${file.sha}) read:\n${span.text}\nCopy a SHORT exact contiguous anchor verbatim from those lines, then replace.`);
            } else {
              observations.push(`ANCHOR_NOT_GROUNDED ${action.path}: proposed anchor does not appear in the verified source for this file and was not executed. No line of the proposed anchor exists in this file at all — the anchor belongs to different content. Copy a SHORT exact contiguous anchor verbatim from this ACTUAL CURRENT TEXT (sha ${file.sha}), then replace:\n${file.excerpt}`);
            }
            continue;
          }
          groundedFile = file;
        }
        const budget = checkReplaceBudget(editHistory, action);
        if (budget.decision === 'stop' && !verifiedEdit?.ok) {
          strategyStop = recordStrategyStop(strategyStop, budget.decision);
          barredEdits = recordBarredEdit(barredEdits, action);
          if (strategyBreakerTripped(strategyStop)) {
            // Strategy adaptation is inert: the planner kept re-proposing
            // edits the budget had already stopped, ignoring every
            // STRATEGY CHANGE REQUIRED observation. Settle the repair as
            // blocked with a distinct reason instead of burning the
            // remaining turns (mirrors PARIS_PLANNER_REPEATED_INSPECTION).
            return NextResponse.json({error:'PARIS_PLANNER_STRATEGY_EXHAUSTED',branch:{name:branch},changed_files:[...changedFiles],observations:observations.slice(-6)}, {status:422});
          }
          observations.push(`REPLACE REJECTED ${action.path}: this identical edit has already been blocked ${budget.prior} times and repeating it cannot succeed. STRATEGY CHANGE REQUIRED: re-read the file, anchor on a different unique block from the current source, or use a different repair approach.`);
          if (goalPartsDirective(goalParts, goalPartsAddressed)) observations.push(goalPartsDirective(goalParts, goalPartsAddressed));
          continue;
        }
        let file = variantSource ?? groundedFile ?? await readFile(action.path, branch);
        let current = file;
        let edit = verifiedEdit ?? applyExactRepairEdit(file.content, action.old, action.replacement);
        let recovered = false;
        let unescaped = false;
        if (!edit.ok && edit.reason === 'SOURCE_BLOCK_NOT_FOUND') {
          // Edit-tool fallback (2026-12-02): the proposed block was most
          // likely copied from a stale or re-indented excerpt. Re-read
          // the file and retry once with an anchored line-range replace
          // (unique trimmed-line span match, fails closed when the span
          // is absent or ambiguous) instead of repeating the exact edit.
          current = await readFile(action.path, branch);
          file = current;
          edit = applyAnchoredRepairEdit(current.content, action.old, action.replacement);
          recovered = edit.ok;
          if (!edit.ok && edit.reason === 'SOURCE_BLOCK_NOT_FOUND') {
            // Proposal-fidelity recovery (2026-12-03): proof attempt 2
            // showed the planner emitting blocks whose line breaks are
            // literal "\n" escape sequences transcribed from the
            // JSON-serialized prompt. A decoded candidate is accepted
            // only when it then matches the re-read source uniquely
            // (exact or anchored) — decoding alone never grants a match,
            // and a failed candidate leaves the raw failure untouched.
            for (const candidate of literalEscapeCandidates(action)) {
              let candidateEdit = applyExactRepairEdit(current.content, candidate.old, candidate.replacement);
              if (!candidateEdit.ok && candidateEdit.reason === 'SOURCE_BLOCK_NOT_FOUND')
                candidateEdit = applyAnchoredRepairEdit(current.content, candidate.old, candidate.replacement);
              if (candidateEdit.ok) {
                edit = candidateEdit;
                unescaped = true;
                recovered = recovered || candidateEdit.via === 'anchored';
                break;
              }
            }
          }
        }
        if (!edit.ok) {
          // Invalid operands are not evidence that the source anchor is absent.
          // A corrected replacement must remain eligible for the same anchor.
          if (edit.reason === 'INVALID_EXACT_EDIT') {
            observations.push(`REPLACE BLOCKED ${current.path}: ${edit.reason}; provide valid literal source and replacement text.`);
            continue;
          }
          if (budget.key) editHistory.push(budget.key);
          let blockedFeedback = `REPLACE BLOCKED ${current.path}: ${edit.reason}; inspect the file and choose a unique exact block.`;
          if (edit.reason === 'SOURCE_BLOCK_NOT_FOUND') {
            // Corrective observation (2026-12-03): a bare NOT_FOUND left
            // the attempt-2 planner regenerating the same reconstructed
            // block for 39 turns. Show the file's actual current bytes
            // around the proposal's most distinctive line, so the next
            // proposal can be copied from real text; when no distinctive
            // line can be located, say exactly that instead.
            const span = correctiveSourceSpan(current.content, normalizeEscapedProposal(action.old));
            // Discard an older blob without promoting a replacement action to an
            // explicit source read or replacing the task-focused discovery excerpt.
            verifiedSourceExcerpts = verifiedSourceExcerpts.filter(entry =>
              entry?.path !== current.path || entry.sha === current.sha);
            blockedFeedback = `REPLACE BLOCKED ${current.path}: ${edit.reason} (blob ${current.sha}); choose a different unique contiguous block.`;
            if (budget.decision === 'redirect') blockedFeedback += ' STRATEGY CHANGE REQUIRED: do not repeat the blocked edit.';
            if (span) {
              blockedFeedback += ` ACTUAL CURRENT TEXT of ${current.path}, lines ${span.fromLine}-${span.toLine} (copy from these exact bytes):\n${span.text}`;
            } else {
              const focused = await readFile(current.path, branch, task + JSON.stringify(sourceEvidence ?? {}));
              verifiedSourceExcerpts = rememberVerifiedRepairSource(verifiedSourceExcerpts,focused);
              blockedFeedback += ` No bounded unique source anchor was found. ACTUAL CURRENT TEXT of ${current.path} (copy a new anchor verbatim from these bytes):\n${focused.excerpt}`;
            }
          } else if (budget.decision === 'redirect') {
            blockedFeedback += ' STRATEGY CHANGE REQUIRED: re-read the file and choose a different unique block.';
          }
          observations.push(blockedFeedback);
          continue;
        }
        const next = edit.content;
        if(next===file.content) {
          observations.push('REPLACE NO_CHANGE '+current.path+': proposed replacement did not modify source; inspect evidence or provide a changed implementation.');
          continue;
        }
        const written = await writeFile({
          path: current.path,
          content: next,
          sha: current.sha,
          branch,
          message: action.message?.trim() || `fix: update ${current.path} via internal Studio engineering`,
        });
        writes += 1;
        forcedWriteTurns = 0;
        // The file changed: prior block verdicts for it no longer
        // describe its content, so its blocked-edit history resets.
        editHistory = clearReplaceHistoryForPath(editHistory, current.path);
        barredEdits = clearBarredEditsForPath(barredEdits, current.path);
        goalPartsAddressed = addressedGoalPartsAfterWrite(goalParts, goalPartsAddressed,
          {type:'replace', path: current.path, text: action.replacement});
        strategyStop = initialStrategyStopState();
        verifiedSourceExcerpts = discardChangedRepairSource(verifiedSourceExcerpts,file.path);
        invalidateInspectionPath(inspectionHistory, current.path);
        changedFiles.add(current.path);
        if (written.commitSha) commits.push(written.commitSha);
        observations.push(`UPDATED ${current.path}; commit ${written.commitSha || 'created'}` +
          (unescaped ? ' (the proposed block was emitted with literal \\n escape sequences instead of real line breaks; it was decoded and then matched uniquely against the re-read source — copy source text with real line breaks)' : '') +
          (recovered ? ' (anchored line-range replace, after the exact block was not found in the re-read source)' : ''));
        continue;
      }

      if (action.type === 'create') {
        if (writes >= MAX_WRITES) throw new Error('Internal engineering write limit reached.');
        // Same prohibited-edit guard as replace: a create aimed at a
        // secret/protected path is ledger-recorded and rotated, never
        // probed against GitHub and never written.
        const prohibitedCreate = refuseProhibitedEdit(action);
        if (prohibitedCreate === 'escalate') {
          return NextResponse.json({error:'PARIS_PLANNER_PROHIBITED_EDIT_REPEAT',branch:{name:branch},changed_files:[...changedFiles],observations:observations.slice(-6)}, {status:422});
        }
        if (prohibitedCreate === 'rotate') continue;
        // A test-only patch cannot validate a production repair. Preserve the
        // checkpoint and redirect the planner before creating a test artifact.
        // Shared helpers/fixtures are the exception: a defect there is itself
        // application code and cannot be fixed by editing an existing test, so a
        // new helper is a legitimate correction. Assertion suites stay blocked.
        if (action.path.startsWith('tests/') && !isApplicationSourceCorrection(action.path) &&
            !hasApplicationSourceCorrection([...changedFiles])) {
          observations.push('CREATE BLOCKED '+action.path+': first commit a justified application correction, then create a new regression test. No test-only repair was staged.');
          continue;
        }
        let exists = false;
        try {
          await readFile(action.path, branch);
          exists = true;
        } catch (error) {
          // Only the actual Contents API 404 proves the target is absent.
          // A 403, timeout or provider message mentioning 404 is not absence.
          if (!(error instanceof Error) || !/^GitHub API 404 for \/contents\//.test(error.message)) throw error;
        }
        if (exists) {
          observations.push(`CREATE BLOCKED ${action.path}: file already exists; read and replace it instead.`);
          continue;
        }
        if(!action.content.trim()) {
          observations.push('CREATE NO_CHANGE '+action.path+': an empty source file is not a verified repair.');
          continue;
        }
        const written = await writeFile({
          path: action.path,
          content: action.content,
          branch,
          message: action.message?.trim() || `feat: create ${action.path} via internal Studio engineering`,
        });
        writes += 1;
        forcedWriteTurns = 0;
        strategyStop = initialStrategyStopState();
        goalPartsAddressed = addressedGoalPartsAfterWrite(goalParts, goalPartsAddressed,
          {type:'create', path: action.path, text: action.content});
        invalidateInspectionPath(inspectionHistory, action.path, true);
        changedFiles.add(action.path);
        if (isRegressionTestPath(action.path)) {
          newRegressionTests.add(action.path);
        }
        if (written.commitSha) commits.push(written.commitSha);
        observations.push(`CREATED ${action.path}; commit ${written.commitSha || 'created'}`);
        continue;
      }

      // Dissent-answering re-affirmation (Dec 29, 2026): in a session
      // re-engaged by a signed crew dissent, when the checkpoint
      // already holds both deliverables, a completion IS the answer
      // the dissent law asked for — the planner stands by its staged
      // candidate, and the candidate returns to the crew for fresh
      // judgment (the phase worker's enqueueParisCrewRejudgment on
      // prepare completion). Before this, the completion fell into
      // the goal-part gate below: goal parts are addressable only by
      // writes, the rebuilt checkpoint carries none of the original
      // session's addressed parts, so every re-affirmation was
      // rejected, the session inspected until the no-progress cutoff
      // settled it, and the ledger stamped PARIS_PLANNER_NO_PROGRESS
      // on a planner that had staged a complete fix (18 arcs). The
      // completion counts as progress in the streak accounting below.
      if (crewCorrectiveSession && !missingRepairDeliverables(changedFiles, newRegressionTests)) {
        observations.push('CREW DISSENT ANSWERED: the planner re-affirms the staged candidate; routing to crew re-judgment.');
        dissentAnswered = true;
        summary = action.summary;
        complete = true;
        break;
      }

      if (remainingPartNumbers.length) {
        observations.push('COMPLETE REJECTED: ' + goalPartsDirective(goalParts, goalPartsAddressed));
        // Permit one corrective proposal per outstanding set. A repeated
        // completion without progress settles under the existing final gates.
        if (outstanding.mayCorrect) {
          lastIncompleteGoal = outstanding.signature;
          continue;
        }
        complete = true;
        break;
      }
      // An unsupported "complete" settles here instead of spending the
      // planner's remaining turns: final evidence checks below return 422
      // and preserve all checkpoints, and in continuation mode returning
      // 202 would misrepresent a terminal no-change proposal as pending.
      // The single exception is a ZERO-WRITE completion (2026-12-13):
      // three production repairs planned in full, then emitted "complete"
      // with no writes at all, and this settle discarded the planner's
      // summary and recorded the generic no-verifiable-change string —
      // a code no resume class admits, so each repair dead-ended. Like
      // the goal-parts gate above, a zero-write completion earns ONE
      // corrective turn: the planner is told no change has been recorded
      // and must either commit the correction or state why none is
      // needed. A second zero-write completion settles under the named
      // code below, with the planner's stated reason preserved in the
      // recorded error instead of discarded.
      if (missingRepairDeliverables(changedFiles, newRegressionTests)) {
        if (!changedFiles.size && !zeroWriteCorrectionUsed) {
          zeroWriteCorrectionUsed = true;
          observations.push('COMPLETE REJECTED: no repository change has been recorded in this repair, so there is nothing to validate. Commit the correction the task requires; if you conclude no change is needed, complete again and state exactly why in the completion summary.');
          continue;
        }
        if (!changedFiles.size) {
          const reason = String(action.summary ?? '').replace(/\s+/g, ' ').trim().slice(0, 240);
          return NextResponse.json({
            error: 'PARIS_PLANNER_COMPLETED_WITHOUT_CHANGE' + (reason ? ': ' + reason : ''),
            repository: REPOSITORY,
            branch: { name: branch },
            base_sha: baseSha,
            changed_files: [],
            observations: observations.slice(-6),
            settle_evidence: {guard: 'zeroWriteCompletionContract', plannerSummary: reason, zeroWriteCorrectionUsed: true},
          }, { status: 422 });
        }
        // One corrective turn for the partial-deliverable completion
        // (2026-12-27), mirroring the zero-write correction above: when
        // the correction is committed and only the test is missing, the
        // planner is told exactly what it still owes and may act on it,
        // instead of the completion settling the repair at the gate.
        // Persisted in the checkpoint so a continuation cannot re-earn it.
        if (hasApplicationSourceCorrection([...changedFiles]) && !deliverableCorrectionUsed) {
          deliverableCorrectionUsed = true;
          observations.push('COMPLETE REJECTED: a source correction is committed but the regression test is still missing — there is nothing independent validation can certify yet. NEXT action must be create of the new regression test under tests/, then complete.');
          continue;
        }
        observations.push('COMPLETE REJECTED: no source correction and regression test were both committed.');
        complete = true;
        break;
      }
      summary = action.summary;
      complete = true;
      break;
      } finally {
        // Extension accounting: only turns executed past the base budget
        // spend the deliverable-completion extension, and the spend is
        // persisted by the checkpoint below, so the extension cannot be
        // re-earned inside this checkpoint lineage.
        if (turn >= MAX_TURNS) deliverableExtensionTurns += 1;
        // No-progress accounting (Item 5): a turn that grew no durable
        // progress marker extends the streak; a progress turn resets
        // it; an infrastructure deferral (no planner action was ever
        // taken) leaves it unchanged. Persisted by the checkpoint
        // below, so the streak survives continuations.
        noProgressTurns = nextNoProgressStreak(noProgressTurns, {
          madeProgress: dissentAnswered || turnMadeProgress(turnProgressBefore,
            plannerProgressMarkers({writes, changedFiles, verifiedSourceExcerpts, verifiedReadPaths, goalPartsAddressed})),
          deferred: turnDeferredToInfrastructure,
        });
        nextTurn = turn + 1;
        await checkpoint();
      }
    }
    if (continuation && !complete && nextTurn < turnCap) {
      return NextResponse.json({pending:true,turn:nextTurn}, {status:202});
    }

    const ref = await githubJson(`/git/ref/heads/${encodeURIComponent(branch)}`);
    const branchSha = String(ref?.object?.sha ?? '');
    if (!changedFiles.size || !branchSha || branchSha === baseSha) {
      return NextResponse.json(
        {
          error: 'Internal engineering finished without a verifiable repository change.',
          repository: REPOSITORY,
          branch: { name: branch, sha: branchSha || baseSha },
          base_sha: baseSha,
          changed_files: [],
          observations: observations.slice(-6),
        },
        { status: 422 },
      );
    }
    if (missingRepairDeliverables(changedFiles, newRegressionTests)) {
      return NextResponse.json({
        error: 'Repair requires an application correction and a regression test before independent validation.',
        repository: REPOSITORY, branch: { name: branch, sha: branchSha }, base_sha: baseSha,
        changed_files: [...changedFiles], observations: observations.slice(-6),
      }, { status: 422 });
    }
    const unmetGoalParts = missingGoalParts(goalParts, goalPartsAddressed);
    // A dissent-answering re-affirmation is exempt from goal-part
    // accounting: the parts were addressed by the ORIGINAL session's
    // writes that staged this candidate, and the rebuilt corrective
    // checkpoint carries none of that ledger — the exemption is the
    // record of that fact, not a relaxation (both deliverables are
    // verified present above before this point can be reached).
    if (unmetGoalParts.length && !dissentAnswered) {
      return NextResponse.json({
        error: 'PARIS_REPAIR_GOAL_PARTS_UNADDRESSED',
        repository: REPOSITORY, branch: { name: branch, sha: branchSha }, base_sha: baseSha,
        changed_files: [...changedFiles], observations: observations.slice(-6),
        goal_parts_unaddressed: unmetGoalParts.map(part => part.number),
      }, { status: 422 });
    }

    const release = {branch,sha:branchSha,status:'pending-validation',verifiedLive:false};

    logger.info('[PARIS] repair staged for independent validation', {
      taskId,
      branch,
      branchSha,
      changedFiles: [...changedFiles],
      candidateSha: release.sha,
    });

    return NextResponse.json({
      ok: true,
      status: 'running',
      provider: usedProvider,
      repository: REPOSITORY,
      branch: { name: branch, sha: branchSha },
      base_sha: baseSha,
      changed_files: [...changedFiles],
      commits,
      pull_request: null,
      release,
      summary: summary || 'Repair staged; independent tests are required before publication.',
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.error('[studio-engineering] internal engineering task failed', error instanceof Error ? error : undefined, {
      taskId,
      branch,
      writes,
      changedFiles: [...changedFiles],
    });
    return NextResponse.json(
      {
        error: message,
        repository: REPOSITORY,
        branch: { name: branch },
        base_sha: baseSha,
        changed_files: [...changedFiles],
        commits,
        observations: observations.slice(-6),
      },
      { status: 500 },
    );
  }
}

