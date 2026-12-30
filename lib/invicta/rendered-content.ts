/**
 * Rendered-content gate for staged Studio deliverables
 * (owner defect report, Dec 28, 2026: the product told a customer
 * "this is the finished product" while the page was BLANK).
 *
 * Digest readback — the platform lane's previous verify — proves the
 * bytes in the workspace are the bytes the model wrote. It does not
 * prove the page SHOWS anything: an index.html whose body is empty,
 * or whose stylesheet hides the whole page, passes every digest check
 * and renders as a blank page. This gate is the missing half of
 * verification: before a job may present a page as its finished
 * deliverable, the rendered output must verifiably contain real
 * content — visible text in the page body (image alt text counts),
 * and no stylesheet rule that hides the entire page.
 *
 * The gate is deliberately conservative in the customer's favor in
 * one direction only: it can FAIL a delivery (the job then ends
 * truthfully failed with INVICTA_PLATFORM_BLANK_DELIVERY, classified
 * Invicta-fault so the credit settle refunds it) — it can never make
 * a blank page pass. Pages whose content is generated entirely at
 * runtime by script cannot be verified this way and do not pass:
 * for this builder the plan contract puts the page's content in the
 * HTML itself (css/js as separate supporting files).
 */

export interface RenderedContentVerdict {
  ok: boolean;
  /** Characters of visible text found in the page body. */
  visibleTextLength: number;
  /** Plain reason when the verdict is not ok. */
  reason: string | null;
}

/** Minimum visible body text for a page to count as having content. */
export const MIN_VISIBLE_TEXT_CHARS = 10;

function decodeEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_m, n: string) => {
      const code = Number(n);
      return code > 0 && code < 0x110000 ? String.fromCodePoint(code) : ' ';
    });
}

/**
 * The text a visitor would actually see in the page body: head
 * content (including the <title> — a titled blank page is still
 * blank) removed, script/style bodies removed, tags stripped, image
 * alt text kept (an image with real alt text is real content).
 */
export function visibleBodyText(html: string): string {
  let body = html;
  const bodyMatch = /<body\b[^>]*>([\s\S]*?)<\/body\s*>/i.exec(html);
  if (bodyMatch) body = bodyMatch[1];
  else body = html.replace(/<head\b[^>]*>[\s\S]*?<\/head\s*>/i, ' ');
  const alts: string[] = [];
  body = body.replace(/<img\b[^>]*\balt\s*=\s*"([^"]*)"/gi, (_m, alt: string) => {
    alts.push(alt);
    return ' ';
  });
  body = body.replace(/<img\b[^>]*\balt\s*=\s*'([^']*)'/gi, (_m, alt: string) => {
    alts.push(alt);
    return ' ';
  });
  const text = body
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style\s*>/gi, ' ')
    .replace(/<[^>]+>/g, ' ');
  return decodeEntities([...alts, text].join(' ')).replace(/\s+/g, ' ').trim();
}

/** A stylesheet rule that hides the whole page renders it blank no
 * matter how much text the HTML carries. */
export function stylesheetHidesPage(cssContents: readonly string[]): boolean {
  for (const css of cssContents) {
    const flat = css.replace(/\/\*[\s\S]*?\*\//g, ' ');
    if (/(?:^|[}\s])(?:html|body|\*)\s*(?:,[^{]*)?\{[^}]*\bdisplay\s*:\s*none\b/i.test(flat)) return true;
    if (/(?:^|[}\s])(?:html|body)\s*(?:,[^{]*)?\{[^}]*\bvisibility\s*:\s*hidden\b/i.test(flat)) return true;
  }
  return false;
}

/** One file of a staged delivery, as read back from the workspace. */
export interface DeliverableFile {
  path: string;
  content: string;
}

function normalizeDeliveredPath(path: string): string {
  const parts: string[] = [];
  for (const segment of path.replace(/\\/g, '/').split('/')) {
    if (!segment || segment === '.') continue;
    if (segment === '..') { parts.pop(); continue; }
    parts.push(segment);
  }
  return parts.join('/');
}

/**
 * Classify one reference found in a delivered HTML/CSS file.
 * Returns the workspace-relative path the reference points at, or
 * null when the reference is not a local file reference at all:
 * absolute URLs (http:, https:, protocol-relative), data:/tel:/
 * mailto: and every other scheme, and pure in-page #anchors are
 * the page's own business — only a reference to a file is the
 * delivery's promise to keep.
 */
export function localReferenceTarget(reference: string, fromPath: string): string | null {
  let ref = reference.trim();
  if (!ref || ref.startsWith('#') || ref.startsWith('//')) return null;
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(ref)) return null;
  ref = ref.split(/[?#]/)[0];
  if (!ref) return null;
  try { ref = decodeURIComponent(ref); } catch { /* keep the raw form */ }
  if (ref.startsWith('/')) return normalizeDeliveredPath(ref.slice(1));
  const dir = fromPath.includes('/') ? fromPath.slice(0, fromPath.lastIndexOf('/')) : '';
  return normalizeDeliveredPath(dir ? `${dir}/${ref}` : ref);
}

function referencesIn(file: DeliverableFile): string[] {
  const refs: string[] = [];
  const lower = file.path.toLowerCase();
  if (/\.html?$/.test(lower)) {
    for (const match of file.content.matchAll(/\b(?:src|href|poster)\s*=\s*"([^"]*)"|\b(?:src|href|poster)\s*=\s*'([^']*)'/gi)) {
      refs.push(match[1] ?? match[2] ?? '');
    }
    for (const match of file.content.matchAll(/\bsrcset\s*=\s*"([^"]*)"|\bsrcset\s*=\s*'([^']*)'/gi)) {
      for (const candidate of (match[1] ?? match[2] ?? '').split(',')) {
        const token = candidate.trim().split(/\s+/)[0];
        if (token) refs.push(token);
      }
    }
  } else if (/\.(?:css|scss)$/.test(lower)) {
    for (const match of file.content.matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\)/gi)) {
      refs.push((match[1] ?? match[2] ?? match[3] ?? '').trim());
    }
    for (const match of file.content.matchAll(/@import\s+(?:"([^"]*)"|'([^']*)')/gi)) {
      refs.push(match[1] ?? match[2] ?? '');
    }
  }
  return refs;
}

/**
 * Phantom-asset gate (owner defect, Dec 28, 2026 — the bakery page
 * staged referencing `hero.jpg`, an image the job never built, and
 * the customer opened her finished page to a broken-image icon).
 *
 * Digest readback proves the delivered bytes are the bytes the
 * model wrote, and the blank-page gate proves the page shows
 * something; neither proves the page's own references resolve.
 * Delivered files are text only, so a page can never ship a photo
 * file beside itself: every local reference in the delivered HTML
 * and CSS — an <img src>, a <link href>, a CSS url() — must name
 * one of the delivered files, or the reference is a phantom and
 * the delivery is lying about what it contains. References a
 * script computes at runtime cannot be enumerated statically and
 * are out of this gate's reach by design; the plan contract puts
 * the page's references in its HTML and CSS.
 *
 * Returns one `from -> reference` string per unresolved local
 * reference, sorted; an empty list means every reference resolves.
 */
export function unresolvedLocalReferences(files: readonly DeliverableFile[]): string[] {
  const delivered = new Set(files.map((f) => normalizeDeliveredPath(f.path)));
  const unresolved = new Set<string>();
  for (const file of files) {
    for (const ref of referencesIn(file)) {
      const target = localReferenceTarget(ref, file.path);
      if (target !== null && !delivered.has(target)) {
        unresolved.add(`${file.path} -> ${ref}`);
      }
    }
  }
  return [...unresolved].sort();
}

/**
 * Every local file target a set of delivered files references,
 * normalized to workspace-relative paths — the same classification
 * the phantom-asset gate applies (absolute URLs, data:/tel:/mailto:
 * and other schemes, and in-page anchors are not file references),
 * sorted and de-duplicated. The phantom gate asks which of these do
 * NOT resolve; the goal-conformance gate in the general lane asks
 * the complementary question — which of them are pictures the
 * delivery actually shows.
 */
export function referencedLocalTargets(files: readonly DeliverableFile[]): string[] {
  const targets = new Set<string>();
  for (const file of files) {
    for (const ref of referencesIn(file)) {
      const target = localReferenceTarget(ref, file.path);
      if (target !== null) targets.add(target);
    }
  }
  return [...targets].sort();
}

/**
 * Assess the staged page (the job's preview/entry HTML plus every
 * stylesheet in the same delivery). `ok` only when the rendered page
 * verifiably shows real content.
 */
export function assessStagedPage(entryHtml: string, cssContents: readonly string[]): RenderedContentVerdict {
  if (stylesheetHidesPage(cssContents)) {
    return { ok: false, visibleTextLength: 0, reason: 'a stylesheet hides the whole page' };
  }
  const visible = visibleBodyText(entryHtml);
  if (visible.length < MIN_VISIBLE_TEXT_CHARS) {
    return {
      ok: false,
      visibleTextLength: visible.length,
      reason: 'the page body has no visible content (blank page)',
    };
  }
  return { ok: true, visibleTextLength: visible.length, reason: null };
}
