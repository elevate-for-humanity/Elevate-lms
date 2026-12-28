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
