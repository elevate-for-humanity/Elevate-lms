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
import { assessStagedPage, unresolvedLocalReferences } from './rendered-content';
import { PAGE_DESIGN_CONTRACT } from './page-design-contract';
import {
  deriveImageNeeds, imageContentType, isCustomerOwnNeed, isImagePath, parseDeclaredAssets, provisionAssets,
  standInSwapNote, type AssetNeed, type CreateImageBytes, type ProvisionedAsset,
} from './asset-provisioning';
import {
  cureGoalPage, drawnHeroArt, extractGoalAsks, goalConformanceDefects, imageCreationFailureDefects, insertHeroIntoPage,
} from './goal-cure';
import {
  closingSummaryNarration, fileReadbackNarration, filesBuiltNarration, needsDetailsNarration,
  pageCheckNarration, placeholderNeeds, planNarration, planReadbackNarration,
  type JobNarrationEvent,
} from './job-narration';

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
  /** The inference dispatch the ledger recorded for this job, when
   * one has begun. A reconciling worker refunds against this exact
   * dispatch — never a guessed one. */
  dispatchId?: string | null;
  /** When the ledger row last changed state (ISO timestamp). The
   * 'planning' liveness window is measured from it. */
  stateChangedAt?: string | null;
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
  /** The platform's image-creation capability, wired by the store
   * from lib/invicta/media.ts (createInvictaImageBytes) — the same
   * creation the media studio sells, with its own metering. When
   * absent, image needs cannot be provisioned and the correction
   * loop falls back to naming them for inline-art correction. */
  createImage?: CreateImageBytes;
  /** The job's own record of its in-job turns (wired by the store
   * to the run's event ledger): defects named, pictures created,
   * stand-ins flagged. Best-effort — recording never fails a job. */
  recordTurn?: (record: PlatformTurnRecord) => Promise<void>;
  /** The crew talking through its work (lib/invicta/job-
   * narration.ts), wired by the store to the run's event ledger.
   * Events are emitted only where the work or the check they
   * describe actually happened — the plan readback after the
   * checkpoint comparison passes, the file readback after the
   * last staged file matches, the rendered-page check only for
   * a page deliverable. Best-effort — narration never fails a
   * job. */
  recordNarration?: (event: JobNarrationEvent) => Promise<void>;
  /** Count this run's recorded check rounds and corrections
   * from the event ledger itself (wired by the store), so the
   * closing summary's numbers are the ledger's own, even when
   * prepare and publish ran in different worker passes. */
  countJobChecks?: () => Promise<{ checks: number; corrections: number }>;
};

/** Emit one narration event, best-effort exactly like the turn
 * record: the telling never fails the job it describes. */
async function narrate(deps: PlatformDeps, event: JobNarrationEvent): Promise<void> {
  try { await deps.recordNarration?.(event); } catch { /* narration never fails the job */ }
}

/** One turn of the in-job correction loop, as recorded on the job. */
export type PlatformTurnRecord = {
  turn: number;
  /** Defects named at the end of this turn (empty on the passing turn). */
  defects: string[];
  imagesCreated: Array<{ path: string; creditsCharged: number; standIn: boolean }>;
  /** Swap notes for stand-in pictures (customer-own material). */
  standInNotes: string[];
  /** What the executor supplied deterministically on this turn to
   * satisfy the goal's own explicit asks (Dec 30, 2026 cure —
   * shared with the general lane, lib/invicta/goal-cure.ts). */
  cures: string[];
};

/** Why a platform job's model output was finally rejected, in the
 * detail the store records on the run's failure_cause event. This
 * lane recorded NO such detail before Dec 30, 2026: two live jobs
 * that morning (b25fbaba, a9bcae64) died as bare
 * INVICTA_PLATFORM_INVALID_MODEL_OUTPUT after exactly one invoke
 * each, with no correction turn and no recorded evidence, because
 * the Dec 28 split-invoke refactor had placed manifest and
 * per-file parsing OUTSIDE the correction loop — a fenced or
 * otherwise off-shape manifest answer failed the job outright
 * instead of being named back for correction. `stage` names which
 * answer failed ('manifest', 'file', or the assembled 'plan');
 * `outputExcerpt` is a bounded head of the rejected answer —
 * enough to see fencing or prose at a glance. */
export type PlatformFailureDetail = {
  stage: 'manifest' | 'file' | 'plan';
  defects: string[];
  outputExcerpt?: string;
  /** The rejected answer's LAST 200 characters, recorded alongside
   * the head excerpt since Dec 31, 2026: every manifest failure on
   * record that day showed a valid JSON head in the excerpt while
   * the actual violation (a parse break or shape defect past the
   * head) sat in the unrecorded tail, so the failure could never
   * be diagnosed from the record afterward. */
  outputTail?: string;
};

const failWithDetail = (code: string, detail: PlatformFailureDetail): never => {
  const error = new Error('INVICTA_PLATFORM_' + code) as Error & { failureDetail?: PlatformFailureDetail };
  error.failureDetail = detail;
  throw error;
};

/**
 * The bounded in-job correction loop (owner direction, Dec 28,
 * 2026: "fix the loop"). One initial answer plus up to three
 * named-defect corrections inside the SAME job, under the SAME
 * dispatch. Why four: every defect class observed in production
 * (unparseable answer, phantom reference, blank page) needed
 * exactly one correction; three corrections give headroom for
 * stacked defects in one answer without an unbounded loop — each
 * turn is a split sequence of invokes (one manifest plus one per
 * file, each inside the adapter's 600s ceiling), so four turns
 * bound a job's planning inside PLATFORM_INFERENCE_LIVENESS_MS,
 * and bound provider spend per job.
 * The gates are at full strength on EVERY turn: the loop
 * converges by satisfying them, never by relaxing them. Provider
 * errors/timeouts are never re-asked (that dispatch may still be
 * live server-side; those reconcile, never replay).
 */
export const PLATFORM_CORRECTION_TURN_LIMIT = 4;

/** Byte cap for a platform-created image inside the package —
 * mirrors the record_plan validation in migration 20261228220000. */
export const PLATFORM_ASSET_MAX_BYTES = 3_000_000;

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
  // Platform-created pictures (asset-provisioning.ts): the preview
  // route serves staged files under nosniff, so an image extension
  // MUST map to its image type or the picture will not render.
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  // Planner-authored SVG markup is a text file (see assertGeneralPath);
  // it must still serve as its image type under nosniff or a logo
  // will not render in the preview.
  svg: 'image/svg+xml; charset=utf-8',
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

const PLATFORM_FILE_RULES =
  'Only text files with extensions ts, tsx, js, jsx, css, scss, html, md, json, txt or svg (an svg is markup — write it as a text file). Never write credentials, env files, auth, config, secret, token or middleware paths, .github content, or node_modules. ' +
  'This builds the files in the customer\u2019s Invicta-provided workspace for review; it does not merge or deploy anywhere.';

/** The completion cap for one turn's manifest invoke. A manifest
 * is paths and one-sentence briefs — small by construction — and
 * the cap keeps it that way: no file content rides in it. The cap
 * must still cover the largest manifest the gates themselves
 * permit: GENERAL_JOB_CAPS.maxFiles (12) files with briefs up to
 * the 600-character limit the manifest parse enforces is ~7,200
 * characters of briefs alone, plus paths and asset prompts. At
 * 1,024 tokens a legal manifest truncated mid-JSON and every
 * correction turn regenerated the same truncation (Dec 31, 2026
 * record: valid JSON head, the violation in the unrecorded tail).
 * 3,072 covers the gates' own worst case with headroom. */
export const PLATFORM_MANIFEST_MAX_TOKENS = 3072;

function manifestPrompt(job: PlatformJob, budget: { promptBytes: number }, correction?: string): string {
  const prompt = JSON.stringify({
    instruction: 'Produce JSON only: {"files":[{"path":"workspace-relative path","brief":"one sentence: what this file contains and does"}],"assets":[{"path":"image path the page references","prompt":"what the picture must show","customerOwn":false}]}. ' +
      'Plan the complete set of files (at most ' + GENERAL_JOB_CAPS.maxFiles + ') that fully achieves the goal in a brand-new, empty workspace. ' +
      'Do NOT write any file contents in this answer — the platform asks for each file separately next, using these briefs. ' +
      'If the goal asks for a page or a website, include an entry file named index.html (with any css/js it needs as separate files). ' +
      PAGE_DESIGN_CONTRACT +
      PLATFORM_FILE_RULES +
      (correction ? ' CORRECTION — your previous answer to this same goal was rejected: ' + correction + ' Produce the complete corrected JSON only.' : ''),
    goal: job.goal,
    workspace: 'invicta_platform',
    files: [],
    context: {},
  });
  if (Buffer.byteLength(prompt) > budget.promptBytes) fail('INTENSITY_CONTEXT_LIMIT');
  return prompt;
}

function filePrompt(job: PlatformJob, budget: { promptBytes: number }, manifest: Array<{ path: string; brief: string }>, target: { path: string; brief: string }, correction?: string): string {
  const prompt = JSON.stringify({
    instruction: 'Produce JSON only: {"path":"' + target.path + '","content":"the complete content of that one file"}. ' +
      'Write exactly the one file named in "write" below — complete and final, following its brief. ' +
      'The full plan manifest is included so every reference between files (links, imports, asset paths) resolves to a file in the plan. ' +
      'Do not write any other file in this answer. ' +
      PAGE_DESIGN_CONTRACT +
      PLATFORM_FILE_RULES +
      (correction ? ' CORRECTION — your previous answer to this same goal was rejected: ' + correction + ' Produce the complete corrected JSON only.' : ''),
    goal: job.goal,
    workspace: 'invicta_platform',
    manifest,
    write: target,
    context: {},
  });
  if (Buffer.byteLength(prompt) > budget.promptBytes) fail('INTENSITY_CONTEXT_LIMIT');
  return prompt;
}

/** Parse one turn's manifest answer: the file plan (paths +
 * briefs) and the declared picture needs. Contents are NOT
 * accepted here — a manifest carrying content is the old
 * whole-page shape this split replaced, and it is invalid model
 * output like any other shape violation. A shape violation is
 * RETURNED (ok:false), not thrown: since Dec 30, 2026 the parse
 * sits INSIDE the correction loop, so an off-shape answer is a
 * named defect for the corrective re-ask, with the rejected
 * answer's head kept as the evidence. A denied path
 * (assertGeneralPath) is ALSO a correctable defect at this stage
 * (Jan 1, 2027): nothing has been written yet, so the planner can
 * rename or drop the entry — a trial job died at this fence after
 * two brief corrections, its terminal reason recorded as a bare
 * scope denial the customer page could not explain. The fences
 * still fail immediately where they guard actual writes (plan
 * assembly, asset provisioning, publish). */
/** Reader-side shape normalization (owner order, Jan 1, 2027: the
 * planner's output is produced and validated in the exact shape
 * the reader expects — when it goes to read the file, it's there).
 * The model regularly wraps its JSON answer in a markdown fence or
 * a sentence of prose; a strict JSON.parse of the raw answer
 * failed those answers outright and the correction loop burned
 * turns re-asking for what was already a valid answer wearing a
 * fence. The reader now unwraps deterministically — a surrounding
 * fence, or the outermost {...} span — and every downstream gate
 * validates the extracted object with the same checks in the same
 * order. An answer carrying no JSON object extracts to itself and
 * fails parsing exactly as before, with the same named defect. */
function extractJsonAnswerText(content: string): string {
  const trimmed = content.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*\n?([\s\S]*?)\n?```$/);
  if (fenced) return fenced[1].trim();
  const start = trimmed.indexOf('{');
  const end = trimmed.lastIndexOf('}');
  if (start >= 0 && end > start) return trimmed.slice(start, end + 1);
  return trimmed;
}

function parsePlatformManifest(content: string):
  | { ok: true; files: Array<{ path: string; brief: string }>; rawAssets: unknown; assets: AssetNeed[] }
  | { ok: false; defect: string } {
  // Every rejection NAMES its specific violation (Dec 31, 2026):
  // until today each of these branches returned the same generic
  // shape text, so the correction loop re-asked with a prompt that
  // told the model nothing about what to change — at temperature
  // 0.1 the re-ask regenerated a materially identical manifest
  // and the same unnamed violation burned all four turns (proof
  // job 06ccf0f8: four identical generic defects, then refund;
  // job 980d0029 converged only on its fourth turn, by variation,
  // not by correction). The gates are unchanged — same checks, in
  // the same order, with the same verdicts — only the defect text
  // now carries the parse error or the broken rule, so a re-ask
  // can actually correct it. The generic sentence stays as the
  // prefix so the defect reads identically in kind to the one the
  // plan backstop has always used.
  const defect = (specific: string): { ok: false; defect: string } =>
    ({ ok: false, defect: PLATFORM_SHAPE_DEFECT + ' Specifically: ' + specific });
  let out: any;
  try { out = JSON.parse(extractJsonAnswerText(content)); } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause);
    return defect('the manifest answer did not parse as JSON (' + message.slice(0, 160) + '). Return the manifest object alone, exactly in the shape asked.');
  }
  if (!Array.isArray(out?.files)) return defect('the manifest carried no "files" list. Return {"files":[...],"assets":[...]} with one entry per file.');
  if (out.files.length < 1) return defect('the manifest "files" list was empty. Plan at least one file.');
  if (out.files.length > GENERAL_JOB_CAPS.maxFiles) return defect('the manifest listed ' + out.files.length + ' files; the limit is ' + GENERAL_JOB_CAPS.maxFiles + '. Plan fewer files — combine related styles and scripts instead of splitting them.');
  const seen = new Set<string>();
  const files: Array<{ path: string; brief: string }> = [];
  const relocatedAssets: Array<Record<string, unknown>> = [];
  for (const [index, entry] of (out.files as Array<any>).entries()) {
    if (typeof entry?.path !== 'string') return defect('file ' + (index + 1) + ' in the manifest had no usable "path" string.');
    // A picture in a BINARY format the platform does not create
    // (avif, ico, bmp, tiff, heic) can never be a text file either —
    // the path fence denies its extension outright. This check must
    // precede the brief check below (Jan 1, 2027, demo job
    // 1c209ea5): an unbriefed picture in "files" drew "the brief for
    // it was missing or empty" turn after turn — an instruction the
    // model cannot follow for a picture, since briefing it only
    // walks it into the fence. Name the real rule on the first
    // turn: pictures are declared under "assets", in a format the
    // platform creates. SVG is NOT in this class: it is XML markup,
    // and demo job 850409c9 proved the planner means to AUTHOR it
    // as a text file — it repeated "logo.svg" through all four
    // turns against this very defect — so the fence admits .svg as
    // a text file and the brief check below treats it as one.
    if (/\.(?:avif|ico|bmp|tiff?|heic|heif)$/i.test(entry.path)) {
      return defect('"' + entry.path + '" is a picture in a format the platform does not create. Pictures are declared under "assets" as .jpg, .png, .webp or .gif, each with a "prompt" saying what the picture must show — do not list pictures in "files", in any format.');
    }
    // A picture declared inside "files" is an asset declaration in
    // the wrong list, not a file missing its brief (Jan 1, 2027):
    // the model plans a page, needs a photo, and writes the asset
    // shape {"path","prompt","customerOwn"} into the files list.
    // The brief check below then named the wrong violation ("give
    // every file a one-sentence brief"), the correction re-ask
    // repeated the same arrangement at low temperature, and four
    // turns burned to a refund (demo job 42a6574f: "menu.jpg").
    // A picture can never be a text file, so the declaration is
    // honored where it belongs — relocated to the assets list,
    // where parseDeclaredAssets validates it like any declared
    // picture (image path, prompt, dedupe). A brief written for a
    // picture serves as its prompt. An image entry carrying
    // neither a prompt nor a brief still fails, naming the real
    // violation this time.
    if (isImagePath(entry.path)) {
      const prompt =
        typeof entry.prompt === 'string' && entry.prompt.trim()
          ? entry.prompt
          : typeof entry.brief === 'string' && entry.brief.trim()
            ? entry.brief
            : null;
      if (!prompt) {
        return defect('"' + entry.path + '" is a picture, not a text file. Pictures are declared under "assets" with a "prompt" saying what the picture must show — do not list pictures in "files".');
      }
      relocatedAssets.push({ path: entry.path, prompt, customerOwn: entry.customerOwn === true });
      continue;
    }
    if (typeof entry?.brief !== 'string' || !entry.brief.trim()) return defect('the brief for "' + entry.path + '" was missing or empty. Give every file a one-sentence brief.');
    if (entry.brief.length > 600) return defect('the brief for "' + entry.path + '" was ' + entry.brief.length + ' characters; the limit is 600. Shorten that brief to one sentence.');
    if (Object.hasOwn(entry ?? {}, 'content')) return defect('"' + entry.path + '" carried its content inside the manifest. The manifest is paths and briefs only — contents are asked for separately, one file at a time.');
    try { assertGeneralPath(entry.path); } catch {
      return defect('"' + entry.path + '" is not a path the workspace can hold. File paths end in .ts, .tsx, .js, .jsx, .css, .scss, .html, .md, .json, .txt or .svg, with no dot-segments and no env, auth, config, credential, secret, token or middleware segments; pictures are declared under "assets", never as files. Rename or drop that entry.');
    }
    if (seen.has(entry.path)) return defect('"' + entry.path + '" appeared more than once in the manifest. List each file exactly once.');
    seen.add(entry.path);
    files.push({ path: entry.path, brief: entry.brief });
  }
  if (files.length < 1) return defect('the manifest planned no text files. A page needs at least its entry file (index.html) in "files"; pictures go in "assets".');
  const declaredAssets = [
    ...(Array.isArray(out?.assets) ? (out.assets as Array<unknown>) : []),
    ...relocatedAssets,
  ];
  return { ok: true, files, rawAssets: declaredAssets, assets: parseDeclaredAssets(declaredAssets) };
}

/** Parse one per-file answer: exactly the requested file, with
 * its complete content; null when the answer is off-shape (a
 * correctable defect for the loop, like the manifest's). Size
 * and total caps are enforced by parsePlatformPlan on the
 * assembled answer, as before. */
function parsePlatformFileAnswer(content: string, expectedPath: string):
  | { ok: true; content: string }
  | { ok: false; defect: string } {
  // Same named-violation rule as the manifest parse (Dec 31,
  // 2026): a bare null told the correction loop nothing, so an
  // off-shape file answer was re-asked blind. Verdicts unchanged.
  const defect = (specific: string): { ok: false; defect: string } =>
    ({ ok: false, defect: PLATFORM_SHAPE_DEFECT + ' Specifically: ' + specific });
  let out: any;
  try { out = JSON.parse(extractJsonAnswerText(content)); } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause);
    return defect('the answer for "' + expectedPath + '" did not parse as JSON (' + message.slice(0, 160) + '). Return the file object alone, exactly in the shape asked.');
  }
  if (out?.path !== expectedPath) return defect('the answer named "' + String(out?.path ?? '') + '" instead of the requested "' + expectedPath + '". Write exactly the one file named in "write".');
  if (typeof out?.content !== 'string' || !out.content.trim() || out.content.includes('\0')) return defect('the answer for "' + expectedPath + '" carried no usable content. Return its complete content as a string.');
  return { ok: true, content: out.content as string };
}

/** The one shape-defect text every parse failure in a turn is
 * named back with — the same words the assembled-plan backstop
 * has always used, so a correction reads identically whichever
 * stage produced it. */
const PLATFORM_SHAPE_DEFECT = 'an answer was not valid JSON in the exact shapes asked: the manifest {"files":[{"path","brief"}],"assets":[{"path","prompt","customerOwn"}]} without file contents, or one file answer {"path","content"} carrying that file\u2019s complete content';

/**
 * One planning turn's model work, split (owner order, Dec 28,
 * 2026, 10:23-10:24 PM ET: split the single plan-and-write invoke
 * so no one call carries a whole page, each call comfortably
 * inside the invoke ceiling even from cold). Until this split a
 * turn was ONE invoke whose answer carried every file's complete
 * content: at the owned CPU worker's calibrated ~6.8 completion
 * tokens/s a whole page needs 110-220s warm (provider_usage_
 * ledger, Dec 28-29, 2026), and anything larger — or any cold
 * start — died at the invoke ceiling with no usage recorded.
 * A turn is now a manifest invoke (paths + briefs + declared
 * pictures, capped at PLATFORM_MANIFEST_MAX_TOKENS) followed by
 * one invoke per file (that file's complete content only, capped
 * at the intensity's per-call completion budget). Each invoke is
 * individually receipt-verified (exactUsage) and the turn's
 * usages are summed into the ONE receipt the checkpoint carries,
 * with the invoke count recorded as `phases` — the database cap
 * scales by it (migration 20261229010000), so the sum can never
 * smuggle more than the per-call cap times the number of calls
 * actually made. The assembled answer is the exact shape
 * parsePlatformPlan has always validated, so every downstream
 * gate (provisioning, reference resolution, blank-page verdict,
 * digests) runs unchanged. Provider errors and timeouts are
 * never re-asked — they propagate exactly as the single invoke's
 * did (that dispatch may still be live server-side; those
 * reconcile, never replay).
 */
type PlatformTurnOutcome =
  | { kind: 'answer'; content: string; receipt: InferenceReceipt }
  | { kind: 'defects'; defects: string[]; detail: PlatformFailureDetail; receipt: InferenceReceipt };

async function invokePlatformTurn(
  adapter: ExactModelAdapter,
  route: { provider: InvictaModelProvider; model: string },
  budget: { promptBytes: number; completionTokens: number },
  job: PlatformJob,
  dispatchId: string,
  correction?: string,
): Promise<PlatformTurnOutcome> {
  const manifestCap = Math.min(PLATFORM_MANIFEST_MAX_TOKENS, budget.completionTokens);
  const manifestResult = await adapter.invoke({ dispatchId, prompt: manifestPrompt(job, budget, correction), model: route.model, maxTokens: manifestCap, intensity: job.intensity });
  const receipts: InferenceReceipt[] = [exactUsage(manifestResult, route, manifestCap, dispatchId)];
  const combineReceipt = (): InferenceReceipt => ({
    dispatchId,
    provider: route.provider,
    model: route.model,
    promptTokens: receipts.reduce((sum, r) => sum + r.promptTokens, 0),
    completionTokens: receipts.reduce((sum, r) => sum + r.completionTokens, 0),
    totalTokens: receipts.reduce((sum, r) => sum + r.totalTokens, 0),
    phases: receipts.length,
    ...(receipts.find((r) => r.billingRequestId)?.billingRequestId
      ? { billingRequestId: receipts.find((r) => r.billingRequestId)?.billingRequestId }
      : {}),
  });
  // Parse failures are CORRECTABLE TURN DEFECTS (Dec 30, 2026):
  // the split-invoke refactor (Dec 28) originally called these
  // parsers on the loop's behalf but let their verdict fail the
  // job outright — one fenced manifest answer killed two live
  // jobs (b25fbaba, a9bcae64) after a single invoke, with no
  // correction turn and no recorded evidence. The turn now
  // returns the defect like every other gate, the caller names
  // it back for a whole-turn re-ask, and only exhaustion fails
  // the job — carrying this detail as its evidence. The receipt
  // covers exactly the invokes actually made.
  const manifest = parsePlatformManifest(manifestResult.content);
  if (manifest.ok === false) {
    return {
      kind: 'defects', defects: [manifest.defect], receipt: combineReceipt(),
      detail: {
        stage: 'manifest', defects: [manifest.defect], outputExcerpt: manifestResult.content.slice(0, 400),
        ...(manifestResult.content.length > 400 ? { outputTail: manifestResult.content.slice(-200) } : {}),
      },
    };
  }
  const files: Array<{ path: string; content: string }> = [];
  for (const entry of manifest.files) {
    const result = await adapter.invoke({ dispatchId, prompt: filePrompt(job, budget, manifest.files, entry, correction), model: route.model, maxTokens: budget.completionTokens, intensity: job.intensity });
    receipts.push(exactUsage(result, route, budget.completionTokens, dispatchId));
    const parsedFile = parsePlatformFileAnswer(result.content, entry.path);
    if (parsedFile.ok === false) {
      return {
        kind: 'defects', defects: [parsedFile.defect], receipt: combineReceipt(),
        detail: {
          stage: 'file', defects: [parsedFile.defect], outputExcerpt: result.content.slice(0, 400),
          ...(result.content.length > 400 ? { outputTail: result.content.slice(-200) } : {}),
        },
      };
    }
    files.push({ path: entry.path, content: parsedFile.content });
  }
  return { kind: 'answer', content: JSON.stringify({ files, assets: manifest.rawAssets ?? [] }), receipt: combineReceipt() };
}

/** Parse and validate one plan answer. Returns the planned files,
 * their contents, and any local references that do not resolve to
 * a delivered file (the phantom-asset pattern) instead of failing
 * on them, so the caller can name them in a corrective re-ask.
 * Every other defect fails with its established code. */
function parsePlatformPlan(content: string): {
  planned: PlatformPlanFile[];
  contents: Map<string, Buffer>;
  unresolved: string[];
  assets: AssetNeed[];
} {
  let out: any;
  try { out = JSON.parse(content); } catch { fail('INVALID_MODEL_OUTPUT'); }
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
  const deliverables = planned.map((f) => ({
    path: f.path,
    content: (contents.get(f.path) as Buffer).toString('utf8'),
  }));
  return { planned, contents, unresolved: unresolvedLocalReferences(deliverables), assets: parseDeclaredAssets(out?.assets) };
}

/**
 * How long a job may sit in 'planning' before its inference
 * dispatch is provably orphaned. The window must cover the
 * SLOWEST LEGITIMATE planning, or a second drain pass refunds a
 * job that is still building (the Dec 28, 2026 failure pattern:
 * overlapping drain passes meeting a minutes-long owned-model
 * generation). After the Dec 28, 2026 timeout fix that bound is:
 * one invoke ceiling of 600s (customer-model-adapter — it covers
 * the measured ~341s GPU cold wake plus a split-call generation),
 * a planning turn of one manifest invoke plus one invoke per
 * file, and up to PLATFORM_CORRECTION_TURN_LIMIT turns — with
 * measured per-invoke durations of at most ~220s (warm CPU tier,
 * provider_usage_ledger Dec 28-29, 2026), a four-turn job with a
 * cold wake and several files per turn legitimately plans for
 * tens of minutes. 45 minutes covers that bound with headroom.
 * The price is slower orphan detection — a worker that truly
 * dies mid-dispatch reconciles within the hour instead of ten
 * minutes, backstopped by the drain's terminal-word sweep — and
 * that is the right trade: a falsely orphaned job is a customer
 * charged for a build we killed, while a slowly reconciled one
 * is only a delayed truth. Past the window the worker that
 * began the dispatch is gone, and the job reconciles against
 * the dispatch the ledger itself recorded.
 */
export const PLATFORM_INFERENCE_LIVENESS_MS = 2_700_000;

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
  if (job.state === 'planning') {
    // Another worker began this job's one inference dispatch.
    // Inside the liveness window that dispatch may still be live:
    // the job is in flight, not wedged, and this pass must not
    // settle it — the store surfaces INFERENCE_IN_FLIGHT and the
    // drain records the run still running. Past the window the
    // dispatch is provably orphaned; reconcile it (the store's
    // settle refunds against the dispatch recorded on the job).
    const beganAt = job.stateChangedAt ? Date.parse(job.stateChangedAt) : NaN;
    if (Number.isFinite(beganAt) && Date.now() - beganAt < PLATFORM_INFERENCE_LIVENESS_MS) {
      fail('INFERENCE_IN_FLIGHT');
    }
    fail('INFERENCE_RECONCILIATION_REQUIRED');
  }
  if (job.state !== 'reserved') fail('INFERENCE_RECONCILIATION_REQUIRED');
  const { route, budget, adapter } = await platformAdapter(deps, job);
  const dispatchId = await deps.store.beginInference(job);
  if (!dispatchId) fail('INFERENCE_RECONCILIATION_REQUIRED');
  // The bounded in-job correction loop (owner directions, Dec 28,
  // 2026, 10:11-10:12 PM ET: "create the picture", "fix the loop",
  // "if it needs something, we create what it needs"). The cycle
  // that used to run OUTSIDE the job — fail, diagnose, land a fix,
  // wait for a build, run a new job — now runs INSIDE it:
  // generation -> self-provisioning of the plan's needs manifest
  // (pictures created through the platform's own image creation
  // and delivered as real files) -> gate validation (reference
  // resolution, rendered content) -> named-defect re-ask, until
  // the staged page passes the gates or PLATFORM_CORRECTION_TURN_
  // LIMIT is reached. Every turn runs under the SAME dispatch;
  // provider errors and timeouts are never re-asked (that dispatch
  // may still be live server-side — those reconcile, never
  // replay). The phantom fence is unchanged on every turn: output
  // whose own references do not resolve after provisioning is
  // never written or recorded. When the bound is exhausted the
  // job fails exactly as before, with the cause recorded.
  let correction: string | undefined;
  let accepted: ReturnType<typeof parsePlatformPlan> | null = null;
  let inference: InferenceReceipt | null = null;
  for (let turn = 1; turn <= PLATFORM_CORRECTION_TURN_LIMIT && !accepted; turn++) {
    const result = await invokePlatformTurn(adapter, route, budget, job, dispatchId, correction);
    inference = result.receipt;
    const record: PlatformTurnRecord = { turn, defects: [], imagesCreated: [], standInNotes: [], cures: [] };
    const noteTurn = async () => {
      try { await deps.recordTurn?.(record); } catch { /* the record never fails the job */ }
    };
    if (result.kind === 'defects') {
      // A manifest or per-file answer arrived off-shape: the
      // defect is named back for a whole-turn re-ask, exactly as
      // gate defects are — the loop, not a verdict (Dec 30, 2026).
      record.defects = result.defects;
      await noteTurn();
      if (turn === PLATFORM_CORRECTION_TURN_LIMIT) failWithDetail('INVALID_MODEL_OUTPUT', result.detail);
      correction = result.defects.join(' ') +
        (deps.createImage
          ? ' Every picture a page uses must be declared in the "assets" manifest (the platform creates and delivers it) or drawn as inline SVG/CSS art inside the delivered files.'
          : ' Every file a page uses must be one of the files you deliver; draw pictures as inline SVG or CSS art inside the delivered files instead of referencing an image file.');
      continue;
    }
    let parsed: ReturnType<typeof parsePlatformPlan> | null = null;
    try {
      parsed = parsePlatformPlan(result.content);
    } catch (cause) {
      if (cause instanceof Error && cause.message === 'INVICTA_PLATFORM_INVALID_MODEL_OUTPUT') {
        record.defects.push(PLATFORM_SHAPE_DEFECT);
        await noteTurn();
        if (turn < PLATFORM_CORRECTION_TURN_LIMIT) {
          correction = PLATFORM_SHAPE_DEFECT + '.';
          continue;
        }
        failWithDetail('INVALID_MODEL_OUTPUT', {
          stage: 'plan', defects: [PLATFORM_SHAPE_DEFECT], outputExcerpt: result.content.slice(0, 400),
        });
      }
      throw cause;
    }
    // SELF-PROVISIONING: walk the needs manifest — the assets the
    // plan declared, plus every image reference the delivered
    // files make that is not itself delivered — and create what
    // is missing through the platform's image creation. Created
    // pictures join the delivery as real files (digest + bytes
    // like every other file), so the page's references resolve
    // against delivered files and the publish gates verify them
    // by readback exactly as written files are verified.
    const textFiles = parsed.planned.map((f) => ({
      path: f.path,
      content: (parsed.contents.get(f.path) as Buffer).toString('utf8'),
    }));
    const deliveredPaths = new Set(parsed.planned.map((f) => f.path));
    const needs = new Map<string, AssetNeed>();
    for (const need of [...parsed.assets, ...deriveImageNeeds(parsed.unresolved, textFiles, job.goal)]) {
      assertGeneralPath(need.path);
      if (!needs.has(need.path)) needs.set(need.path, need);
    }
    let uncreated: AssetNeed[] = [];
    const provisionFailures = new Map<string, string>();
    if (needs.size && deps.createImage) {
      const provisioning = await provisionAssets({
        needs: [...needs.values()],
        deliveredPaths,
        createImage: deps.createImage,
      });
      uncreated = provisioning.uncreated;
      for (const failure of provisioning.failures) provisionFailures.set(failure.path, failure.reason);
      for (const asset of provisioning.provisioned as ProvisionedAsset[]) {
        if (asset.bytes.length > PLATFORM_ASSET_MAX_BYTES) { uncreated.push({ path: asset.path, kind: 'image', prompt: asset.prompt, customerOwn: asset.standIn }); continue; }
        parsed.planned.push({ path: asset.path, action: 'create', contentDigest: digest(asset.bytes), bytes: asset.bytes.length });
        parsed.contents.set(asset.path, asset.bytes);
        deliveredPaths.add(asset.path);
        record.imagesCreated.push({ path: asset.path, creditsCharged: asset.creditsCharged, standIn: asset.standIn });
        if (asset.standIn) record.standInNotes.push(standInSwapNote(asset));
      }
      if (parsed.planned.length > GENERAL_JOB_CAPS.maxFiles) fail('PLAN_TOO_LARGE');
    } else if (needs.size) {
      uncreated = [...needs.values()];
    }
    // — THE DETERMINISTIC CURE (owner ruling, Dec 30, 2026 —
    // shared with the general lane, lib/invicta/goal-cure.ts).
    // This lane's gates never checked the delivery against the
    // GOAL at all: a staged page could omit the brief's phone,
    // address or photo and still pass. The cure supplies the
    // goal's explicit asks on the delivered page itself — visible
    // phone, visible address, the asked-for picture created or
    // drawn — before the gates judge it, and the goal-conformance
    // gate below then verifies the cured page at full strength.
    const setTextContent = (path: string, content: string) => {
      const bytes = Buffer.from(content, 'utf8');
      if (bytes.length > GENERAL_JOB_CAPS.maxFileBytes) fail('PLAN_TOO_LARGE');
      parsed.contents.set(path, bytes);
      const plannedEntry = parsed.planned.find((f) => f.path === path);
      if (plannedEntry) { plannedEntry.contentDigest = digest(bytes); plannedEntry.bytes = bytes.length; }
    };
    const entryPath = parsed.planned.some((f) => f.path === 'index.html') ? 'index.html'
      : parsed.planned.find((f) => /\.html?$/i.test(f.path))?.path;
    if (entryPath) {
      const cureTextFiles = parsed.planned
        .filter((f) => !isImagePath(f.path))
        .map((f) => ({ path: f.path, content: (parsed.contents.get(f.path) as Buffer).toString('utf8') }));
      const cure = cureGoalPage({
        goal: job.goal,
        entryPath,
        entryHtml: (parsed.contents.get(entryPath) as Buffer).toString('utf8'),
        textFiles: cureTextFiles,
        deliveredPaths,
        uncreatedImagePaths: new Set(uncreated.map((need) => need.path)),
        // The provisioning failure map rides along ONLY when this
        // job has a creation capability: a recorded failure must
        // stay visible as a defect (goal-cure.ts), while a job
        // with no seam at all keeps the drawn-art cure.
        creationFailures: deps.createImage ? provisionFailures : undefined,
      });
      for (const [path, curedContent] of cure.updatedFiles) setTextContent(path, curedContent);
      record.cures.push(...cure.cures);
      if (cure.heroInsertPath) {
        const heroNeed: AssetNeed = {
          path: cure.heroInsertPath, kind: 'image',
          prompt: 'Photograph for a customer\'s page: ' + cure.heroAlt + '. Context from the customer\'s own brief: ' + job.goal.slice(0, 600),
          customerOwn: isCustomerOwnNeed(cure.heroAlt),
        };
        let heroPlaced = false;
        let heroCreationFailed = false;
        if (deps.createImage) {
          const attempt = await provisionAssets({ needs: [heroNeed], deliveredPaths, createImage: deps.createImage });
          const asset = attempt.provisioned[0] as ProvisionedAsset | undefined;
          if (asset && asset.bytes.length <= PLATFORM_ASSET_MAX_BYTES) {
            parsed.planned.push({ path: asset.path, action: 'create', contentDigest: digest(asset.bytes), bytes: asset.bytes.length });
            parsed.contents.set(asset.path, asset.bytes);
            deliveredPaths.add(asset.path);
            record.imagesCreated.push({ path: asset.path, creditsCharged: asset.creditsCharged, standIn: asset.standIn });
            if (asset.standIn) record.standInNotes.push(standInSwapNote(asset));
            const entryDir = entryPath.includes('/') ? entryPath.slice(0, entryPath.lastIndexOf('/') + 1) : '';
            const src = cure.heroInsertPath.startsWith(entryDir) ? cure.heroInsertPath.slice(entryDir.length) : cure.heroInsertPath;
            setTextContent(entryPath, insertHeroIntoPage((parsed.contents.get(entryPath) as Buffer).toString('utf8'), { path: src, alt: cure.heroAlt }));
            record.cures.push('the goal asks for a photo ("' + (extractGoalAsks(job.goal).photoAsk ?? '').slice(0, 90) + '") and the page showed none; the system created the picture and placed it at the top of the page');
            heroPlaced = true;
          } else if (attempt.failures.length) {
            provisionFailures.set(cure.heroInsertPath, attempt.failures[0].reason);
            heroCreationFailed = true;
          }
        }
        if (!heroPlaced && !heroCreationFailed) {
          setTextContent(entryPath, insertHeroIntoPage((parsed.contents.get(entryPath) as Buffer).toString('utf8'), { artHtml: drawnHeroArt(job.goal, cure.heroAlt) }));
          record.cures.push('the goal asks for a photo ("' + (extractGoalAsks(job.goal).photoAsk ?? '').slice(0, 90) + '") and the page showed none; picture creation ' +
            (deps.createImage ? 'could not produce it' : 'is not available in this job') +
            ', so the system placed drawn artwork at the top of the page so the page is complete, and the job\'s record carries the swap');
        }
        // When heroCreationFailed is set, NOTHING is placed and no
        // cure is claimed: the failure map now carries the hero
        // path, and imageCreationFailureDefects (below) names it
        // as this turn's defect — the correction loop retries
        // creation, and at the bound the job fails with the
        // failure in its record.
        if (parsed.planned.length > GENERAL_JOB_CAPS.maxFiles) fail('PLAN_TOO_LARGE');
      }
      for (const need of uncreated) {
        const reason = provisionFailures.get(need.path);
        if (reason && record.cures.some((entry) => entry.includes(need.path))) {
          record.cures.push('picture creation reported for ' + need.path + ': ' + reason);
        }
      }
    }
    // GATE VALIDATION at full strength, this turn, on the CURED
    // delivery: every local reference must resolve to a delivered
    // file, a page deliverable must render real content, and the
    // delivery must satisfy the goal's own explicit asks.
    const allFiles = parsed.planned.map((f) => ({
      path: f.path,
      content: isImagePath(f.path) ? '' : (parsed.contents.get(f.path) as Buffer).toString('utf8'),
    }));
    const unresolvedNow = unresolvedLocalReferences(allFiles);
    const defects: string[] = [];
    if (unresolvedNow.length) {
      defects.push('its pages referenced files that were not delivered (' + unresolvedNow.join('; ') + ')');
    }
    for (const need of uncreated) {
      // A need the cure covered (drawn art took the picture's
      // place; the reference is gone from the final files) is not
      // a defect — the swap is on the job's record.
      const stillReferenced = allFiles.some((f) => f.content.includes(need.path));
      if (!stillReferenced) continue;
      if (!unresolvedNow.some((entry) => entry.endsWith(need.path))) {
        defects.push('a declared picture could not be created (' + need.path + ')');
      }
    }
    const entryFile = allFiles.find((f) => f.path === 'index.html') ?? allFiles.find((f) => /\.html?$/i.test(f.path));
    if (entryFile) {
      const css = allFiles.filter((f) => f.path.toLowerCase().endsWith('.css')).map((f) => f.content);
      const verdict = assessStagedPage(entryFile.content, css);
      if (!verdict.ok) defects.push('the page would render blank (' + (verdict.reason ?? 'no visible content') + ')');
      defects.push(...goalConformanceDefects(job.goal, allFiles, new Set(parsed.planned.map((f) => f.path))));
    }
    // A genuine image-creation failure on a photo-ask goal is a
    // defect in its own right (goal-cure.ts): the correction loop
    // retries creation, and at the bound the job fails with the
    // failure named in its record — it never passes with drawn
    // art standing in for the photograph the goal demanded.
    defects.push(...imageCreationFailureDefects(
      job.goal,
      deps.createImage ? provisionFailures : undefined,
      new Set(parsed.planned.map((f) => f.path)),
    ));
    record.defects = defects;
    await noteTurn();
    if (!defects.length) { accepted = parsed; break; }
    if (turn === PLATFORM_CORRECTION_TURN_LIMIT) failWithDetail('INVALID_MODEL_OUTPUT', { stage: 'plan', defects });
    correction = defects.join(' ') +
      (deps.createImage
        ? ' Every picture a page uses must be declared in the "assets" manifest (the platform creates and delivers it) or drawn as inline SVG/CSS art inside the delivered files.'
        : ' Every file a page uses must be one of the files you deliver; draw pictures as inline SVG or CSS art inside the delivered files instead of referencing an image file.');
  }
  const { planned, contents } = accepted as ReturnType<typeof parsePlatformPlan>;
  // Write before the plan is recorded: a file that cannot be written
  // is a pre-plan failure (refundable); once the plan is durable the
  // job may only settle staged or truthfully failed.
  for (const file of planned) {
    await deps.files.put(ownerId, runId, file.path, contents.get(file.path) as Buffer);
  }
  // The build, told as it stands: the files exist in the job's
  // workspace folder now, whatever the plan recording below does.
  await narrate(deps, filesBuiltNarration(planned.map((f) => f.path), 'your Invicta workspace'));
  const checkpoint: PlatformCheckpoint = {
    runId, ownerId, workspace: 'invicta_platform',
    files: planned, inference: inference as InferenceReceipt, creditReceiptId: job.creditReceiptId,
  };
  if (!await deps.store.savePlan(job, checkpoint)) fail('PLAN_NOT_DURABLE');
  const saved = await deps.store.loadCheckpoint(runId, ownerId);
  if (!saved || canonical(saved) !== canonical(checkpoint)) fail('PLAN_NOT_DURABLE');
  // The plan, and its readback check, told only now that the
  // comparison above has actually passed.
  await narrate(deps, planNarration(planned.map((f) => f.path), 'your Invicta workspace'));
  await narrate(deps, planReadbackNarration(planned.length));
  return checkpoint;
}

function assertCheckpoint(job: PlatformJob, c: PlatformCheckpoint) {
  const route = exactInvictaModelRoute(job.modelId);
  const budget = INVICTA_GENERAL_BUDGETS[job.intensity];
  // Split-invoke receipts (Dec 28, 2026): the completion cap
  // scales by the receipt's invoke count (`phases` — one manifest
  // invoke plus one per file, so at most 1 + maxFiles), mirroring
  // migration 20261229010000's record_plan rule. A receipt
  // without `phases` is a legacy single-invoke receipt and
  // validates exactly as before.
  const phases = c.inference?.phases ?? 1;
  if (!route || c.runId !== job.runId || c.ownerId !== job.ownerId || c.workspace !== 'invicta_platform' ||
      c.creditReceiptId !== job.creditReceiptId ||
      !Array.isArray(c.files) || c.files.length < 1 || c.files.length > GENERAL_JOB_CAPS.maxFiles ||
      c.inference?.provider !== route.provider || c.inference?.model !== route.model ||
      !idPattern.test(c.inference?.dispatchId ?? '') ||
      !Number.isSafeInteger(phases) || phases < 1 || phases > 1 + GENERAL_JOB_CAPS.maxFiles ||
      !Number.isSafeInteger(c.inference.promptTokens) || c.inference.promptTokens < 1 ||
      !Number.isSafeInteger(c.inference.completionTokens) || c.inference.completionTokens < 1 ||
      c.inference.completionTokens > budget.completionTokens * phases ||
      !Number.isSafeInteger(c.inference.totalTokens) || c.inference.totalTokens < c.inference.promptTokens + c.inference.completionTokens ||
      (c.inference.provider !== 'elevate' && !idPattern.test(c.inference.billingRequestId ?? ''))) fail('CHECKPOINT_MISMATCH');
  const seen = new Set<string>();
  for (const f of c.files) {
    assertGeneralPath(f.path);
    if (seen.has(f.path) || f.action !== 'create' || !hashPattern.test(f.contentDigest) ||
        !Number.isSafeInteger(f.bytes) || f.bytes < 1 ||
        f.bytes > (isImagePath(f.path) ? PLATFORM_ASSET_MAX_BYTES : GENERAL_JOB_CAPS.maxFileBytes)) fail('CHECKPOINT_MISMATCH');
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
  // The file verification, told now that every staged file has
  // actually been read back and matched. Checks this publish ran
  // are also counted locally, as the closing summary's fallback
  // when the store did not wire the ledger count.
  let localChecks = 1;
  await narrate(deps, fileReadbackNarration(c.files.length));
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
    // Phantom-asset gate (Dec 28, 2026): the same readback must not
    // reference what the delivery does not contain — a hero image
    // that was never built renders as a broken-image icon on the
    // customer's finished page. Prepare rejects such output before
    // the plan exists; this is the backstop for any checkpoint that
    // reached 'planned' by another path. Invicta-fault
    // (INVICTA_PLATFORM_PHANTOM_ASSET_DELIVERY): the settle refunds
    // it like every other engine-side delivery failure.
    const deliveredFiles = c.files.map((f) => ({
      path: f.path,
      content: readbacks.get(f.path)?.toString('utf8') ?? '',
    }));
    if (unresolvedLocalReferences(deliveredFiles).length) fail('PHANTOM_ASSET_DELIVERY');
    // The rendered-page check, told now that both of its gates
    // (real visible content; every reference delivered) have
    // actually run on the read-back bytes and passed.
    localChecks += 1;
    await narrate(deps, pageCheckNarration());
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
  // The closing word, from the ledger's own counts: files
  // delivered (the staged receipt), checks recorded on the run
  // (every correction-loop turn ran the delivery gates; each
  // named check event is a check that ran and passed — the
  // store's count includes the ones this publish just emitted),
  // and corrections the loop actually made. Without the store's
  // count the line falls back to this publish's own checks and
  // claims no corrections it cannot see.
  const ledgerCounts = await (async () => {
    try { return await deps.countJobChecks?.(); } catch { return undefined; }
  })();
  await narrate(deps, closingSummaryNarration({
    filesDelivered: c.files.length,
    checksRun: ledgerCounts?.checks ?? localChecks,
    correctionsMade: ledgerCounts?.corrections ?? 0,
  }));
  // The post-build clarifying question: the staged files
  // themselves are scanned for details that are still
  // placeholders, and the question names exactly those — the
  // deliverable is already in front of the customer.
  const needs = placeholderNeeds(
    c.files
      .filter((f) => !isImagePath(f.path))
      .map((f) => ({ path: f.path, content: readbacks.get(f.path)?.toString('utf8') ?? '' })),
  );
  if (needs.length) {
    await narrate(deps, needsDetailsNarration(needs, 'your page is built and staged above'));
  }
  return receipt;
}
