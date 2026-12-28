import { createHash } from 'node:crypto';
import {
  exactInvictaModelRoute,
  INVICTA_GENERAL_BUDGETS,
  type InvictaIntensity,
  type InvictaModelId,
  type InvictaModelProvider,
} from './model-catalog';
import type {
  ExactModelAdapter,
  InferenceReceipt,
} from './customer-coding-candidate';
import { assertGeneralPath, GENERAL_JOB_CAPS } from './customer-general-executor';
import { assessStagedPage } from './rendered-content';

/**
 * Invicta's platform-workspace job executor — the sibling of the
 * general customer executor (customer-general-executor.ts) for
 * customers who have NOT connected their own GitHub/Supabase.
 *
 * Elizabeth's ruling (Dec 27, 2026): connecting accounts is an
 * optional plug-in, never a gate — a basic job runs in the
 * Invicta-provided workspace. This lane is that workspace:
 *
 *   plan   — one exact-receipt model call turns the free-form goal
 *            into a bounded set of complete file writes for a fresh,
 *            empty workspace;
 *   build  — every planned file is written to the job's own folder in
 *            the private 'invicta-workspaces' storage bucket, scoped
 *            <owner>/<run>/… — never to a shared checkout, never to
 *            another customer's folder;
 *   verify — every written file is read back and matched against its
 *            planned content digest before the job may settle.
 *
 * The fences mirror the general lane's: the durable checkpoint holds
 * content digests only (file content lives in the bucket, not the
 * ledger), a failure before the plan is durable returns the credit
 * reservation, a failure after it ends the job truthfully failed with
 * its reason recorded — never a fake success, never a silent strand.
 * Verification is file-level readback only: the result receipt
 * carries testsVerified:false and deploymentVerified:false, exactly
 * like the general lane's.
 */
export type PlatformJobState = 'reserved' | 'planning' | 'planned' | 'staged' | 'refunded' | 'failed';
export type PlatformJob = {
  runId: string; ownerId: string;
  scope: { workspace: 'invicta_platform'; user_id: string };
  goal: string;
  modelId: InvictaModelId; intensity: InvictaIntensity;
  creditReceiptId: string; creditCost: number; state: PlatformJobState;
  result?: PlatformResult | null;
};
export type PlatformPlanFile = {
  path: string; action: 'create';
  contentDigest: string; bytes: number;
};
export type PlatformCheckpoint = {
  runId: string; ownerId: string; workspace: 'invicta_platform';
  files: PlatformPlanFile[];
  inference: InferenceReceipt; creditReceiptId: string;
};
export type PlatformResult = {
  runId: string; workspace: 'invicta_platform';
  files: Array<{ path: string; contentDigest: string }>;
  previewFile: string;
  provider: InvictaModelProvider; model: string; creditReceiptId: string;
  status: 'platform_staged'; testsVerified: false; deploymentVerified: false;
};
export type PlatformFileStore = {
  put(ownerId: string, runId: string, path: string, bytes: Buffer): Promise<void>;
  get(ownerId: string, runId: string, path: string): Promise<Buffer | null>;
};
export type PlatformJobStore = {
  load(runId: string, ownerId: string): Promise<PlatformJob | null>;
  /** Recheck credit receipt and scope through the credit ledger, not client flags. */
  verifyCredit(job: PlatformJob): Promise<boolean>;
  /** Atomically fences one provider dispatch; no repeat if response is lost. */
  beginInference(job: PlatformJob): Promise<string | null>;
  /** Write digests only; file content stays in the workspace bucket. */
  savePlan(job: PlatformJob, checkpoint: PlatformCheckpoint): Promise<boolean>;
  loadCheckpoint(runId: string, ownerId: string): Promise<PlatformCheckpoint | null>;
  recordStaged(job: PlatformJob, result: PlatformResult): Promise<boolean>;
  /** Return the reservation when provably no build could have started. */
  refund(job: PlatformJob, dispatchId: string | null): Promise<boolean>;
  /** End the job truthfully failed (no refund) with the reason recorded. */
  fail(job: PlatformJob, reason: string): Promise<boolean>;
};
export type PlatformDeps = {
  store: PlatformJobStore;
  files: PlatformFileStore;
  adapter(profile: { provider: InvictaModelProvider; model: string; intensity: InvictaIntensity }): Promise<ExactModelAdapter | null>;
};

export const INVICTA_PLATFORM_BUCKET = 'invicta-workspaces';
export function platformFilePath(ownerId: string, runId: string, path: string): string {
  return ownerId + '/' + runId + '/' + path;
}

const CONTENT_TYPES: Record<string, string> = {
  html: 'text/html; charset=utf-8',
  css: 'text/css; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  jsx: 'text/plain; charset=utf-8',
  ts: 'text/plain; charset=utf-8',
  tsx: 'text/plain; charset=utf-8',
  scss: 'text/plain; charset=utf-8',
  json: 'application/json; charset=utf-8',
  md: 'text/markdown; charset=utf-8',
  txt: 'text/plain; charset=utf-8',
};

export function contentTypeForPath(path: string): string {
  const ext = path.split('.').pop()?.toLowerCase() ?? '';
  return CONTENT_TYPES[ext] ?? 'text/plain; charset=utf-8';
}

const idPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const hashPattern = /^[a-f0-9]{64}$/;
const canonical = (v: unknown): string => JSON.stringify((function sort(x: unknown): unknown { return Array.isArray(x) ? x.map(sort) : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)).map(([k, y]) => [k, sort(y)])) : x; })(v));
const digest = (v: string | Buffer) => createHash('sha256').update(v).digest('hex');
const fail = (code: string): never => { throw new Error('INVICTA_PLATFORM_' + code); };

function assertJob(job: PlatformJob, runId: string, ownerId: string) {
  if (job.runId !== runId || job.ownerId !== ownerId || job.scope?.workspace !== 'invicta_platform' ||
    job.scope?.user_id !== ownerId ||
    !idPattern.test(runId) || !idPattern.test(ownerId) || !idPattern.test(job.creditReceiptId) ||
    !Number.isInteger(job.creditCost) || job.creditCost < 0 ||
    !exactInvictaModelRoute(job.modelId) || !Object.hasOwn(INVICTA_GENERAL_BUDGETS, job.intensity) ||
    typeof job.goal !== 'string' || !job.goal.trim() || Buffer.byteLength(job.goal) > 4000) fail('JOB_IDENTITY_INVALID');
}

async function requireJob(deps: PlatformDeps, runId: string, ownerId: string) {
  const job = await deps.store.load(runId, ownerId);
  if (!job) fail('JOB_MISSING');
  assertJob(job, runId, ownerId);
  if (!await deps.store.verifyCredit(job)) fail('CREDIT_RECEIPT_UNVERIFIED');
  return job;
}

function exactUsage(r: Awaited<ReturnType<ExactModelAdapter['invoke']>>, route: { provider: InvictaModelProvider; model: string }, max: number, dispatchId: string): InferenceReceipt {
  const u = r.usage;
  if (r.provider !== route.provider || r.model !== route.model || !u ||
    ![u.promptTokens, u.completionTokens, u.totalTokens].every((n) => Number.isSafeInteger(n) && n > 0) ||
    u.completionTokens > max || u.totalTokens < u.promptTokens + u.completionTokens ||
    (r.provider !== 'elevate' && !idPattern.test(r.billingRequestId ?? '')) ||
    typeof r.content !== 'string' || !r.content.trim()) fail('MODEL_RECEIPT_UNVERIFIED');
  return { dispatchId, provider: r.provider, model: r.model, promptTokens: u.promptTokens, completionTokens: u.completionTokens, totalTokens: u.totalTokens, ...(r.billingRequestId ? { billingRequestId: r.billingRequestId } : {}) };
}

async function platformAdapter(deps: PlatformDeps, job: PlatformJob) {
  const route = exactInvictaModelRoute(job.modelId);
  if (!route) fail('SELECTED_MODEL_UNAVAILABLE');
  const budget = INVICTA_GENERAL_BUDGETS[job.intensity];
  const adapter = await deps.adapter({ ...route, intensity: job.intensity });
  if (!adapter || adapter.provider !== route.provider || adapter.model !== route.model || !await adapter.available() ||
    (job.modelId === 'elevate' && job.intensity === 'deep' && adapter.tier !== 'gpu')) fail('SELECTED_MODEL_UNAVAILABLE');
  return { route, budget, adapter };
}

function planPrompt(job: PlatformJob, budget: { promptBytes: number }): string {
  const prompt = JSON.stringify({
    instruction: 'Produce JSON only: {"files":[{"path":"workspace-relative path","content":"complete new file content"}]}. ' +
      'Plan the smallest set of files (at most ' + GENERAL_JOB_CAPS.maxFiles + ') that fully achieves the goal in a brand-new, empty workspace. ' +
      'If the goal asks for a page or a website, include an entry file named index.html (with any css/js it needs as separate files). ' +
      'Only text files with extensions ts, tsx, js, jsx, css, scss, html, md, json or txt. Never write credentials, env files, auth, config, secret, token or middleware paths, .github content, or node_modules. ' +
      'This builds the files in the customer\u2019s Invicta-provided workspace for review; it does not merge or deploy anywhere.',
    goal: job.goal,
    workspace: 'invicta_platform',
    files: [],
    context: {},
  });
  if (Buffer.byteLength(prompt) > budget.promptBytes) fail('INTENSITY_CONTEXT_LIMIT');
  return prompt;
}

/** Plan the job, write its files into the workspace bucket, and
 * durably checkpoint the planned digests. Any ambiguous provider
 * dispatch must be reconciled, not replayed. */
export async function prepareCustomerPlatformJob(deps: PlatformDeps, runId: string, ownerId: string): Promise<PlatformCheckpoint> {
  const job = await requireJob(deps, runId, ownerId);
  if (job.state === 'planned' || job.state === 'staged') {
    const checkpoint = await deps.store.loadCheckpoint(runId, ownerId);
    if (!checkpoint) fail('PLAN_MISSING');
    assertCheckpoint(job, checkpoint);
    return checkpoint;
  }
  if (job.state !== 'reserved') fail('INFERENCE_RECONCILIATION_REQUIRED');
  const { route, budget, adapter } = await platformAdapter(deps, job);
  const prompt = planPrompt(job, budget);
  const dispatchId = await deps.store.beginInference(job);
  if (!dispatchId) fail('INFERENCE_RECONCILIATION_REQUIRED');
  const result = await adapter.invoke({ dispatchId, prompt, model: route.model, maxTokens: budget.completionTokens, intensity: job.intensity });
  const inference = exactUsage(result, route, budget.completionTokens, dispatchId);
  let out: any;
  try { out = JSON.parse(result.content); } catch { fail('INVALID_MODEL_OUTPUT'); }
  if (!Array.isArray(out?.files) || out.files.length < 1 || out.files.length > GENERAL_JOB_CAPS.maxFiles) fail('INVALID_MODEL_OUTPUT');
  const planned: PlatformPlanFile[] = [];
  const contents = new Map<string, Buffer>();
  const seen = new Set<string>();
  let totalBytes = 0;
  for (const entry of out.files as Array<any>) {
    if (typeof entry?.path !== 'string' || typeof entry?.content !== 'string' || !entry.content.trim() || entry.content.includes('\0')) fail('INVALID_MODEL_OUTPUT');
    assertGeneralPath(entry.path);
    if (seen.has(entry.path)) fail('INVALID_MODEL_OUTPUT');
    seen.add(entry.path);
    const bytes = Buffer.from(entry.content, 'utf8');
    if (bytes.length > GENERAL_JOB_CAPS.maxFileBytes) fail('PLAN_TOO_LARGE');
    totalBytes += bytes.length;
    if (totalBytes > GENERAL_JOB_CAPS.maxTotalBytes) fail('PLAN_TOO_LARGE');
    planned.push({ path: entry.path, action: 'create', contentDigest: digest(bytes), bytes: bytes.length });
    contents.set(entry.path, bytes);
  }
  if (!planned.length) fail('NO_VALID_CHANGE');
  // Write before the plan is recorded: a file that cannot be written
  // is a pre-plan failure (refundable); once the plan is durable the
  // job may only settle staged or truthfully failed.
  for (const file of planned) {
    await deps.files.put(ownerId, runId, file.path, contents.get(file.path) as Buffer);
  }
  const checkpoint: PlatformCheckpoint = {
    runId, ownerId, workspace: 'invicta_platform',
    files: planned, inference, creditReceiptId: job.creditReceiptId,
  };
  if (!await deps.store.savePlan(job, checkpoint)) fail('PLAN_NOT_DURABLE');
  const saved = await deps.store.loadCheckpoint(runId, ownerId);
  if (!saved || canonical(saved) !== canonical(checkpoint)) fail('PLAN_NOT_DURABLE');
  return checkpoint;
}

function assertCheckpoint(job: PlatformJob, c: PlatformCheckpoint) {
  const route = exactInvictaModelRoute(job.modelId);
  const budget = INVICTA_GENERAL_BUDGETS[job.intensity];
  if (!route || c.runId !== job.runId || c.ownerId !== job.ownerId || c.workspace !== 'invicta_platform' ||
      c.creditReceiptId !== job.creditReceiptId ||
      !Array.isArray(c.files) || c.files.length < 1 || c.files.length > GENERAL_JOB_CAPS.maxFiles ||
      c.inference?.provider !== route.provider || c.inference?.model !== route.model ||
      !idPattern.test(c.inference?.dispatchId ?? '') ||
      !Number.isSafeInteger(c.inference.promptTokens) || c.inference.promptTokens < 1 ||
      !Number.isSafeInteger(c.inference.completionTokens) || c.inference.completionTokens < 1 ||
      c.inference.completionTokens > budget.completionTokens ||
      !Number.isSafeInteger(c.inference.totalTokens) || c.inference.totalTokens < c.inference.promptTokens + c.inference.completionTokens ||
      (c.inference.provider !== 'elevate' && !idPattern.test(c.inference.billingRequestId ?? ''))) fail('CHECKPOINT_MISMATCH');
  const seen = new Set<string>();
  for (const f of c.files) {
    assertGeneralPath(f.path);
    if (seen.has(f.path) || f.action !== 'create' || !hashPattern.test(f.contentDigest) ||
        !Number.isSafeInteger(f.bytes) || f.bytes < 1 || f.bytes > GENERAL_JOB_CAPS.maxFileBytes) fail('CHECKPOINT_MISMATCH');
    seen.add(f.path);
  }
}

/** Verify every written file by readback from the workspace bucket,
 * then record the staged delivery. Re-running after a lost response
 * reconciles from the bucket's actual state. */
export async function publishCustomerPlatformJob(deps: PlatformDeps, runId: string, ownerId: string): Promise<PlatformResult> {
  const job = await requireJob(deps, runId, ownerId);
  if (job.state === 'staged' && job.result) return job.result;
  if (job.state !== 'planned') fail('PLAN_REQUIRED');
  const c = await deps.store.loadCheckpoint(runId, ownerId);
  if (!c) fail('PLAN_MISSING');
  assertCheckpoint(job, c);
  const readbacks = new Map<string, Buffer>();
  for (const f of c.files) {
    const readback = await deps.files.get(ownerId, runId, f.path);
    if (!readback || digest(readback) !== f.contentDigest || readback.length !== f.bytes) fail('READBACK_UNVERIFIED');
    readbacks.set(f.path, readback);
  }
  const paths = c.files.map((f) => f.path);
  const previewFile = paths.includes('index.html') ? 'index.html'
    : paths.includes('src/index.html') ? 'src/index.html'
    : paths.find((p) => p.toLowerCase().endsWith('.html')) ?? paths[0];
  // Rendered-content gate (owner defect, Dec 28, 2026 — a customer
  // was told "this is the finished product" over a BLANK page):
  // digest readback proves the bytes are the bytes the model wrote;
  // it does not prove the page shows anything. When the deliverable
  // is a page, the rendered output must verifiably contain real
  // content before the job may stage and present itself as finished.
  // A blank delivery fails here — truthfully failed, Invicta-fault
  // (INVICTA_PLATFORM_BLANK_DELIVERY), so the credit settle refunds
  // it — never staged, never presented as a finished product.
  if (/\.html?$/i.test(previewFile)) {
    const entry = readbacks.get(previewFile)?.toString('utf8') ?? '';
    const css = c.files
      .filter((f) => f.path.toLowerCase().endsWith('.css'))
      .map((f) => readbacks.get(f.path)?.toString('utf8') ?? '');
    if (!assessStagedPage(entry, css).ok) fail('BLANK_DELIVERY');
  }
  const route = exactInvictaModelRoute(job.modelId);
  if (!route) fail('SELECTED_MODEL_UNAVAILABLE');
  const receipt: PlatformResult = {
    runId, workspace: 'invicta_platform',
    files: c.files.map((f) => ({ path: f.path, contentDigest: f.contentDigest })),
    previewFile,
    provider: route.provider, model: route.model, creditReceiptId: job.creditReceiptId,
    status: 'platform_staged', testsVerified: false, deploymentVerified: false,
  };
  if (!await deps.store.recordStaged(job, receipt)) fail('COMMIT_RECEIPT_NOT_DURABLE');
  return receipt;
}
