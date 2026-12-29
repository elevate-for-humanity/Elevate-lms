/**
 * Studio REPLAY — the two-pane demonstration view (owner spec,
 * Dec 28, 2026): "when she's typing, it's showing up in the other
 * screen." Left: the coding, as it is written. Right: the page,
 * visibly building from that code. Paced as a DEMONSTRATION, not a
 * log dump: one stage at a time, each stage lands before the next
 * begins, code reveals line by line at a pace a first-time customer
 * can follow, and every label is in plain words.
 *
 * This module is the pure core shared by the server feed
 * (replay-feed.ts) and the client component (InvictaReplayView.tsx):
 * the feed shape, the stage derivation, the pacing math, the
 * right-pane assembly from the job's real files, and the hands-on
 * try-it transform. No server-only imports — it runs in tests and in
 * the browser.
 */

export type ReplayFileState = 'planned' | 'written' | 'verified';

export interface ReplayFeedFile {
  path: string;
  /** Plain-words name for the file's part of the page. */
  label: string;
  /** The file's real content when the feed could read it. */
  content: string | null;
  contentTruncated: boolean;
  state: ReplayFileState;
}

export interface ReplayFeedData {
  run: {
    id: string;
    goal: string;
    status: string;
    previewUrl: string | null;
    createdAt: string;
    completedAt: string | null;
  };
  kind: 'studio' | 'browser';
  /** 'platform' = Invicta-provided workspace; 'workspace' = the
   * customer's connected repo lane; null = not a build lane. */
  lane: 'platform' | 'workspace' | null;
  staged: boolean;
  previewFile: string | null;
  /** The recorded failure reason when the run failed. */
  failure: string | null;
  terminal: boolean;
  steps: Array<{ id: string; ordinal: number; name: string; status: string }>;
  files: ReplayFeedFile[];
}

/** Plain-words label for a file's part of the build. */
export function friendlyFileLabel(path: string): string {
  const base = path.split('/').pop()?.toLowerCase() ?? path.toLowerCase();
  if (base.endsWith('.html') || base.endsWith('.htm')) return 'The page itself — its words and layout';
  if (base.endsWith('.css') || base.endsWith('.scss')) return 'The colors and styling';
  if (base.endsWith('.js') || base.endsWith('.jsx')) return 'The buttons and actions';
  if (base.endsWith('.ts') || base.endsWith('.tsx')) return 'The working code';
  if (base.endsWith('.md') || base.endsWith('.txt')) return 'The written notes';
  if (base.endsWith('.json')) return 'The settings';
  return `The file ${path}`;
}

export type ReplayStageKind = 'goal' | 'plan' | 'file' | 'verify' | 'result' | 'failed';

export interface ReplayStage {
  id: string;
  kind: ReplayStageKind;
  /** Plain-words heading. */
  title: string;
  /** Plain-words explanation of what is happening and why. */
  caption: string;
  /** Text revealed unit by unit (the goal, or a file's code). */
  revealText: string | null;
  /** 'char' for the typed goal, 'line' for code. */
  revealUnit: 'char' | 'line';
  filePath: string | null;
  /** False while the underlying work has not happened yet — the
   * presenter waits on a not-ready stage instead of skipping it. */
  ready: boolean;
}

const FAILED_CAPTIONS: Record<string, string> = {
  INVICTA_PLATFORM_BLANK_DELIVERY:
    'The page came out blank, so we did not call it finished — a finished product has to show something. Your credits for this job were refunded.',
};

export function buildReplayStages(feed: ReplayFeedData): ReplayStage[] {
  const stages: ReplayStage[] = [];
  stages.push({
    id: 'goal',
    kind: 'goal',
    title: 'What you asked for',
    caption: 'This is the job, in your words. Watch the other screen answer it — one step at a time.',
    revealText: feed.run.goal,
    revealUnit: 'char',
    filePath: null,
    ready: true,
  });

  const parts = feed.files.map((f) => f.label);
  stages.push({
    id: 'plan',
    kind: 'plan',
    title: 'The plan',
    caption:
      feed.files.length > 0
        ? `Your job is built from ${feed.files.length} part${feed.files.length === 1 ? '' : 's'}: ${parts.join('; ')}. Each part is written on the left and appears on the right as it lands.`
        : 'The crew is planning your job — deciding what parts your page needs.',
    revealText: null,
    revealUnit: 'line',
    filePath: null,
    ready: feed.files.length > 0 || feed.steps.length > 0,
  });

  for (const file of feed.files) {
    stages.push({
      id: `file:${file.path}`,
      kind: 'file',
      title: file.label,
      caption:
        file.state === 'planned'
          ? `Next, this part gets written: ${file.path}.`
          : `Writing ${file.path} — watch it appear on the right.`,
      revealText: file.content,
      revealUnit: 'line',
      filePath: file.path,
      ready: file.state !== 'planned' || feed.terminal,
    });
  }

  if (feed.run.status === 'failed' || feed.failure) {
    stages.push({
      id: 'failed',
      kind: 'failed',
      title: 'This job could not finish',
      caption:
        (feed.failure && FAILED_CAPTIONS[feed.failure]) ||
        'The job stopped before finishing, and the reason is recorded on the job. Nothing here is presented as a finished product.',
      revealText: null,
      revealUnit: 'line',
      filePath: null,
      ready: true,
    });
    return stages;
  }

  stages.push({
    id: 'verify',
    kind: 'verify',
    title: 'Checking the work',
    caption:
      'Every part is read back and checked — and the page itself is checked to be sure it really shows something — before anyone calls it finished.',
    revealText: null,
    revealUnit: 'line',
    filePath: null,
    ready: feed.staged || feed.run.status === 'completed',
  });

  stages.push({
    id: 'result',
    kind: 'result',
    title: 'Your finished page',
    caption: feed.run.previewUrl
      ? 'This is the real page your job built, exactly as it was saved. It is also waiting in your Library.'
      : 'Your job is finished. Its files are saved with the job.',
    revealText: null,
    revealUnit: 'line',
    filePath: null,
    ready: Boolean(feed.run.previewUrl) || feed.run.status === 'completed',
  });

  return stages;
}

/**
 * The furthest stage whose underlying work actually exists. A
 * presenter may fast-forward through ready stages, but it may
 * never land on — or report as done — a stage whose work has not
 * happened yet: a skip is a fast-forward through what exists,
 * never a claim about what does not. (Dec 28, 2026 walk: the
 * "Skip to the finished page" control presented the finished-page
 * stage, with every step marked complete, while the job was still
 * planning — a false completion report to the customer.)
 */
export function replayFurthestReadyStageIndex(stages: readonly ReplayStage[]): number {
  let furthest = 0;
  for (let i = 0; i < stages.length; i++) {
    if (stages[i].ready) furthest = i;
  }
  return furthest;
}

/* ------------------------------------------------------------------ */
/* Pacing — the demonstration clock. Each stage lands before the next */
/* begins: a stage is complete only when its reveal has finished AND  */
/* its minimum dwell has passed.                                      */
/* ------------------------------------------------------------------ */

/** Milliseconds per revealed line of code (long files reveal faster
 * per line so a stage stays watchable; never a fast-scrolling wall). */
export function replayLineMs(lineCount: number): number {
  if (lineCount <= 30) return 120;
  if (lineCount <= 80) return 70;
  return 40;
}

/** Milliseconds per typed character of the goal. */
export const REPLAY_CHAR_MS = 18;

/** A stage never advances faster than this, however short it is. */
export const REPLAY_STAGE_MIN_DWELL_MS = 1500;

export function replayStageUnits(stage: ReplayStage): number {
  if (!stage.revealText) return 0;
  if (stage.revealUnit === 'char') return stage.revealText.length;
  return stage.revealText.split('\n').length;
}

export function replayRevealedUnits(stage: ReplayStage, elapsedMs: number): number {
  const total = replayStageUnits(stage);
  if (total === 0) return 0;
  const perUnit = stage.revealUnit === 'char' ? REPLAY_CHAR_MS : replayLineMs(total);
  return Math.min(total, Math.floor(Math.max(0, elapsedMs) / perUnit));
}

/** True when the stage has fully landed: reveal done + dwell passed. */
export function replayStageComplete(stage: ReplayStage, elapsedMs: number): boolean {
  if (elapsedMs < REPLAY_STAGE_MIN_DWELL_MS) return false;
  return replayRevealedUnits(stage, elapsedMs) >= replayStageUnits(stage);
}

/** The visible slice of a stage's reveal text at a point in the pace. */
export function replayRevealedText(stage: ReplayStage, elapsedMs: number): string {
  if (!stage.revealText) return '';
  const units = replayRevealedUnits(stage, elapsedMs);
  if (stage.revealUnit === 'char') return stage.revealText.slice(0, units);
  return stage.revealText.split('\n').slice(0, units).join('\n');
}

/* ------------------------------------------------------------------ */
/* Right-pane assembly + the hands-on try-it layer.                    */
/*                                                                     */
/* The assembling render is built from the job's REAL files as they  */
/* exist at that moment: the entry HTML with its own stylesheet and  */
/* script inlined (relative references the sandboxed frame cannot    */
/* resolve on its own). Once the job stages, the component switches  */
/* to the product's own preview URL — the real served page.          */
/* ------------------------------------------------------------------ */

export interface HandsOnEdit {
  /** Replacement text for the page's first headline. */
  headline?: string;
  /** Accent color (hex) applied to headlines, links and buttons. */
  accent?: string;
}

function escapeHtmlText(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** The page's current first headline text, if it has one. */
export function extractHeadline(html: string): string | null {
  const match = /<h1\b[^>]*>([\s\S]*?)<\/h1\s*>/i.exec(html) ?? /<h2\b[^>]*>([\s\S]*?)<\/h2\s*>/i.exec(html);
  if (!match) return null;
  const text = match[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  return text || null;
}

function applyHeadline(html: string, headline: string): string {
  const escaped = escapeHtmlText(headline);
  if (/<h1\b[^>]*>[\s\S]*?<\/h1\s*>/i.test(html)) {
    return html.replace(/(<h1\b[^>]*>)[\s\S]*?(<\/h1\s*>)/i, `$1${escaped}$2`);
  }
  return html.replace(/(<h2\b[^>]*>)[\s\S]*?(<\/h2\s*>)/i, `$1${escaped}$2`);
}

function pathBasename(path: string): string {
  return path.split('/').pop() ?? path;
}

function refMatches(ref: string, filePath: string): boolean {
  const clean = ref.replace(/^\.\//, '').replace(/^\//, '');
  return clean === filePath || pathBasename(clean) === pathBasename(filePath);
}

/**
 * Assemble a renderable document from a set of the job's files.
 * `paths` limits which files take part (the parts that have landed
 * so far). Returns null when the entry file's content isn't known.
 */
export function assemblePreviewDocument(
  files: readonly ReplayFeedFile[],
  entryPath: string,
  paths?: ReadonlySet<string>,
  edit?: HandsOnEdit,
): string | null {
  const usable = files.filter((f) => f.content !== null && (!paths || paths.has(f.path)));
  const entry = usable.find((f) => f.path === entryPath);
  if (!entry?.content) return null;
  let html = entry.content;
  if (edit?.headline) html = applyHeadline(html, edit.headline);

  const css = usable.filter((f) => f.path.toLowerCase().endsWith('.css'));
  html = html.replace(/<link\b[^>]*href\s*=\s*"([^"]+)"[^>]*>/gi, (whole, href: string) => {
    const file = css.find((f) => refMatches(href, f.path));
    return file ? `<style>\n${file.content}\n</style>` : whole;
  });
  const js = usable.filter((f) => /\.(?:js|jsx)$/i.test(f.path));
  html = html.replace(/<script\b[^>]*src\s*=\s*"([^"]+)"[^>]*>\s*<\/script\s*>/gi, (whole, src: string) => {
    const file = js.find((f) => refMatches(src, f.path));
    return file ? `<script>\n${file.content}\n</script>` : whole;
  });
  if (edit?.accent && /^#[0-9a-f]{6}$/i.test(edit.accent)) {
    const override = `<style>\n/* Your try-it change */\nh1, h2 { color: ${edit.accent} !important; }\na { color: ${edit.accent} !important; }\nbutton { background-color: ${edit.accent} !important; border-color: ${edit.accent} !important; }\n</style>`;
    html = /<\/head\s*>/i.test(html) ? html.replace(/<\/head\s*>/i, `${override}</head>`) : override + html;
  }
  return html;
}
