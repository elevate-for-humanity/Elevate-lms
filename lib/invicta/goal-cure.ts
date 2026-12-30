import { isImagePath } from './asset-provisioning';
import { referencedLocalTargets, visibleBodyText } from './rendered-content';

/**
 * The goal-conformance gate and the executor's deterministic cure —
 * one module for both Studio job lanes (general and platform),
 * because the owner's ruling (Dec 30, 2026) binds them identically:
 *
 *   The gate names what the GOAL explicitly demands that the
 *   delivered page does not show — a photo the brief asks for, the
 *   phone number the brief names as visible text, the street
 *   address the brief names in the page. The cure is the other
 *   half of that sentence: for everything in that class, the
 *   EXECUTOR supplies it deterministically inside the job instead
 *   of spending correction turns asking the model to volunteer it.
 *
 * The proof job that forced this (f5437b0a, Dec 30, 2026): the
 * gate caught every defect on turn 1 and named them for four
 * turns; the model never printed the phone or the address and
 * never declared the picture it referenced, so the loop exhausted
 * and refunded a job whose brief was fully specified. A gate that
 * can name a defect the system itself can cure must cure it:
 *
 *   - phone: the goal's own number, printed as visible text in
 *     the page's own call-to-action (the tel: link's text — the
 *     button's styling, the number a visitor can read), or in a
 *     contact line the cure adds at the page's foot;
 *   - address: the goal's own address, printed as a visible line
 *     in the page;
 *   - photo: a picture the page references but nothing delivered
 *     is provisioned through the lanes' asset provisioning (the
 *     callers' step, before this cure runs); when the page never
 *     references the picture the goal asks for at all, the caller
 *     first tries to create the real picture for the path this
 *     module names. Inside the creation seam the order is
 *     generation, then licensed stock (the owner's fallback
 *     order, Dec 30, 2026). Drawn art is placed ONLY when the
 *     job has no creation capability to fail: when creation was
 *     tried and genuinely failed, the reference is left standing
 *     and the failure becomes a named defect
 *     (imageCreationFailureDefects) — never a silent cure into a
 *     pass.
 *
 * Every cure is recorded on the job's own record, quoting the
 * goal's words, so the customer and the ledger can see exactly
 * what the system supplied and why. The cure adds NOTHING the
 * goal did not ask for: asks the goal never makes are never
 * invented here — a goal with no photo, phone or address in it
 * produces no defects and no cures.
 */

export type GoalAsks = {
  /** The goal's photo ask, in its own words (e.g. "a hero photo of fresh bread and pastries"), when it makes one. */
  photoAsk: string | null;
  /** The phone number the goal names: as written, and digits-only. */
  phone: { raw: string; digits: string } | null;
  /** The street address the goal names, in its own words. */
  address: string | null;
};

/** The goal's explicit asks, extracted from its own words — the
 * exact extractions the Dec 30, 2026 goal-conformance gate was
 * built on, shared now by the gate and the cure so the two can
 * never disagree about what the goal demands. */
export function extractGoalAsks(goal: string): GoalAsks {
  const photo = /(?:\b(?:a|an|the)\s+)?(?:\bhero\s+)?\b(?:photo|photograph|picture|image)\b[^.,;]*/i.exec(goal);
  const phoneMatch = /\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}/.exec(goal);
  const address = /\b\d{1,6}\s+(?:[A-Za-z0-9.'-]+\s+){1,4}(?:Street|St|Avenue|Ave|Road|Rd|Boulevard|Blvd|Drive|Dr|Lane|Ln|Court|Ct|Way|Place|Pl)\b/i.exec(goal);
  return {
    photoAsk: photo ? photo[0].trim() : null,
    phone: phoneMatch
      ? { raw: phoneMatch[0], digits: phoneMatch[0].replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '') }
      : null,
    address: address ? address[0] : null,
  };
}

/** The goal's explicit asks, checked against the delivered page —
 * the goal-conformance gate (Dec 30, 2026, the §5 proof job).
 * Three asks are extracted from the goal's own words, each checked
 * against what a visitor would actually see:
 *   - a photo/picture the brief demands must be IN the delivery:
 *     a picture file a delivered page references and that will
 *     exist (delivered, provisioned, or already in the repository),
 *     or — only in a job with no creation capability — the scene
 *     drawn as inline SVG art in the page. (In a job WITH creation,
 *     the executors never let art close this ask on a failure:
 *     cureGoalPage names the hero path for a real creation
 *     attempt, and a failed attempt is a defect, below.) A brief
 *     that asks for a photo and a page that shows neither is a
 *     plan that ignored its brief.
 *   - a phone number the brief names must appear as VISIBLE text
 *     (visibleBodyText: tags and attributes stripped, so the
 *     target of a tel: link — which no visitor ever reads — does
 *     not count; the number printed in the page does).
 *   - a street address the brief names must appear in the page's
 *     visible text, in the brief's own words.
 * Each miss is a named defect quoting the brief's own ask. The
 * executors run the deterministic cure (below) BEFORE this gate
 * judges the page, so a miss that survives to a defect here is
 * one the cure could not supply — never one it did not try. */
export function goalConformanceDefects(
  goal: string,
  textFiles: Array<{ path: string; content: string }>,
  deliveredPaths: ReadonlySet<string>,
): string[] {
  const asks = extractGoalAsks(goal);
  const defects: string[] = [];
  const htmlFiles = textFiles.filter((f) => /\.html?$/i.test(f.path));
  const visibleText = htmlFiles.map((f) => visibleBodyText(f.content)).join(' ');
  if (asks.photoAsk) {
    const referencedImages = referencedLocalTargets(textFiles)
      .filter((target) => isImagePath(target) && deliveredPaths.has(target));
    const inlineArt = htmlFiles.some((f) => /<svg\b/i.test(f.content));
    if (!referencedImages.length && !inlineArt) {
      defects.push('the goal asks for a photo ("' + asks.photoAsk.slice(0, 90) + '") but no delivered page shows one — declare the picture in the "assets" manifest and reference that exact path in the page so the platform creates and delivers it, or draw the scene as inline SVG art inside the page');
    }
  }
  if (asks.phone) {
    if (!visibleText.replace(/\D/g, '').includes(asks.phone.digits)) {
      defects.push('the phone number ' + asks.phone.raw + ' named in the goal does not appear as visible text in the delivered page — print the number in the page where a visitor can read it (the target of a tel: link is not visible text)');
    }
  }
  if (asks.address) {
    const normalize = (s: string) => s.toLowerCase().replace(/[.,]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!normalize(visibleText).includes(normalize(asks.address))) {
      defects.push('the address ' + asks.address + ' named in the goal does not appear in the delivered page — print the address in the page where a visitor can read it');
    }
  }
  return defects;
}

/** The named defects for genuine image-creation failures on a
 * photo-ask goal (owner's rule, Dec 30, 2026): when the goal
 * explicitly asks for a photo, creation was attempted, and it
 * failed — with the creation seam's own fallback (licensed stock)
 * already exhausted inside the seam — the failure is a DEFECT,
 * never a cure. The correction loop retries creation on the next
 * turn; at the turn bound the job fails with this defect in its
 * failure detail, and the owner's fault-based refund law treats
 * it as what it is: a platform-side failure, not a delivered
 * page. Drawn art remains the cure only for a job with NO
 * creation capability at all (no failure map is passed then, and
 * this function returns nothing). */
export function imageCreationFailureDefects(
  goal: string,
  creationFailures: ReadonlyMap<string, string> | undefined,
  deliveredPaths: ReadonlySet<string>,
): string[] {
  const asks = extractGoalAsks(goal);
  if (!asks.photoAsk || !creationFailures) return [];
  const defects: string[] = [];
  for (const [path, reason] of creationFailures) {
    if (!isImagePath(path) || deliveredPaths.has(path)) continue;
    defects.push(
      'image creation failed for ' + path + ': ' + reason +
      ' — the goal asks for a photo ("' + asks.photoAsk.slice(0, 90) + '") and no photograph could be created or supplied for it; drawn artwork is not a substitute for a photograph the goal explicitly asks for',
    );
  }
  return defects;
}

/** Named colors the cure's drawn art can use, keyed by the words a
 * brief uses for them. A brief that names its colors gets art in
 * its own palette; a brief that names none gets the platform's
 * warm default. Deterministic — the same brief always yields the
 * same art. */
const NAMED_COLORS: Array<{ word: string; hex: string }> = [
  { word: 'burgundy', hex: '#7A1E2B' },
  { word: 'maroon', hex: '#5E1224' },
  { word: 'cream', hex: '#FFF6E9' },
  { word: 'gold', hex: '#C9A227' },
  { word: 'navy', hex: '#1F3350' },
  { word: 'forest green', hex: '#1E4D3B' },
  { word: 'green', hex: '#2E7D4F' },
  { word: 'royal blue', hex: '#274690' },
  { word: 'blue', hex: '#2B6CB0' },
  { word: 'purple', hex: '#5B2A86' },
  { word: 'pink', hex: '#D96C9E' },
  { word: 'red', hex: '#B3372F' },
  { word: 'orange', hex: '#D97B29' },
  { word: 'brown', hex: '#7A4A21' },
  { word: 'black', hex: '#1A1A1A' },
  { word: 'white', hex: '#FFFFFF' },
  { word: 'gray', hex: '#6B7280' },
  { word: 'grey', hex: '#6B7280' },
  { word: 'teal', hex: '#177E7A' },
];

function goalPalette(goal: string): { background: string; band: string; accent: string } {
  const lower = goal.toLowerCase();
  const found = NAMED_COLORS.filter((c) => new RegExp('\\b' + c.word + '\\b').test(lower)).map((c) => c.hex);
  const light = found.find((hex) => ['#FFF6E9', '#FFFFFF'].includes(hex));
  const dark = found.find((hex) => !['#FFF6E9', '#FFFFFF', '#C9A227'].includes(hex));
  const accent = found.find((hex) => hex === '#C9A227') ?? found.find((hex) => hex !== light && hex !== dark);
  return {
    background: light ?? '#FFF6E9',
    band: dark ?? '#7A1E2B',
    accent: accent ?? '#C9A227',
  };
}

/** The drawn-art block the cure places where a picture belongs:
 * a complete inline SVG scene in the brief's own palette, titled
 * with the picture the brief asked for. It is drawn art and says
 * so in its title — never presented as a photograph. */
export function drawnHeroArt(goal: string, alt: string): string {
  const palette = goalPalette(goal);
  const title = alt.replace(/[<>&"]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 630" role="img" aria-label="' + title + '" style="width:100%;height:auto;display:block">' +
    '<title>Drawn artwork: ' + title + '</title>' +
    '<rect width="1200" height="630" fill="' + palette.background + '"/>' +
    '<rect y="470" width="1200" height="160" fill="' + palette.band + '"/>' +
    '<circle cx="950" cy="150" r="80" fill="' + palette.accent + '"/>' +
    '<ellipse cx="380" cy="430" rx="190" ry="70" fill="' + palette.accent + '"/>' +
    '<ellipse cx="620" cy="445" rx="150" ry="55" fill="' + palette.band + '"/>' +
    '<ellipse cx="820" cy="432" rx="170" ry="62" fill="' + palette.accent + '" opacity="0.75"/>' +
    '<rect x="140" y="180" width="420" height="26" rx="13" fill="' + palette.band + '"/>' +
    '<rect x="140" y="230" width="300" height="18" rx="9" fill="' + palette.band + '" opacity="0.55"/>' +
    '</svg>';
}

/** A compact drawn-art data URI, for replacing a CSS url() that
 * pointed at a picture that could not be created: the stylesheet
 * keeps a real, rendering background instead of a broken one. */
export function drawnArtDataUri(goal: string): string {
  const palette = goalPalette(goal);
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 630">' +
    '<rect width="1200" height="630" fill="' + palette.background + '"/>' +
    '<rect y="470" width="1200" height="160" fill="' + palette.band + '"/>' +
    '<circle cx="950" cy="150" r="80" fill="' + palette.accent + '"/>' +
    '<ellipse cx="450" cy="435" rx="220" ry="70" fill="' + palette.accent + '"/>' +
    '</svg>';
  return 'data:image/svg+xml;utf8,' + encodeURIComponent(svg);
}

export type GoalCureInput = {
  goal: string;
  /** The entry page's path within the delivery. */
  entryPath: string;
  /** The entry page's current HTML (the page the gates judge). */
  entryHtml: string;
  /** Every delivered text file, for reference checks across files (the entry page may be styled by a CSS file that references the picture). */
  textFiles: Array<{ path: string; content: string }>;
  /** Paths that will exist in the delivery AFTER this turn's provisioning (delivered + provisioned + already present). */
  deliveredPaths: ReadonlySet<string>;
  /** Image paths referenced by the delivery that provisioning could NOT create this turn. */
  uncreatedImagePaths: ReadonlySet<string>;
  /** Why picture creation failed this turn, by image path —
   * present ONLY when the job has a creation capability and it
   * was actually tried (the executors pass their provisioning
   * failure map; a job with no creation seam passes nothing).
   * A path with a recorded creation failure is NEVER art-swapped
   * and its absence is never cured over: the failure surfaces as
   * a named defect (imageCreationFailureDefects, below) so the
   * job fails visibly instead of passing with drawn art in a
   * photograph's place (owner's rule, Dec 30, 2026, after proof
   * job f5d34f7a passed with drawn art while the image provider
   * was refusing every call). */
  creationFailures?: ReadonlyMap<string, string>;
};

export type GoalCureResult = {
  /** Updated contents for any text file the cure changed, keyed by path (always includes the entry page when it changed). */
  updatedFiles: Map<string, string>;
  /** What the system supplied, in words that quote the goal — recorded on the job's own record. */
  cures: string[];
  /** When the goal asks for a photo, the page shows none, and no
   * reference exists to cure in place: the caller provisions a
   * real picture for this path (through the same provisioning
   * path declared assets use) and re-runs the cure with the path
   * delivered; when creation fails, the caller records the
   * failure as a named defect and places NO art (art is placed
   * only when the job has no creation capability at all). Null
   * when no such insert is needed. */
  heroInsertPath: string | null;
  /** The alt text for the hero insert, from the goal's own ask. */
  heroAlt: string;
};

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Insert a block immediately before </body> (or at the end when
 * the page has no body tag) — the page's foot, where contact
 * lines belong. */
function insertBeforeBodyEnd(html: string, block: string): string {
  const match = /<\/body\s*>/i.exec(html);
  if (match) return html.slice(0, match.index) + block + '\n' + html.slice(match.index);
  return html + '\n' + block;
}

/**
 * Cure the entry page (and any stylesheet that references an
 * uncreated picture) so the delivery satisfies the goal's own
 * explicit asks. Pure and deterministic: the same goal and page
 * always produce the same cured page. The caller runs this AFTER
 * provisioning (so a picture that could be created already has
 * been) and BEFORE the gates judge the page, then re-checks the
 * gates on the cured contents. Cures are returned for the job's
 * record; a page that already satisfies the goal is returned
 * untouched with no cures.
 */
export function cureGoalPage(input: GoalCureInput): GoalCureResult {
  const asks = extractGoalAsks(input.goal);
  const updatedFiles = new Map<string, string>();
  const cures: string[] = [];
  let html = input.entryHtml;
  const entryPath = input.entryPath;
  const visible = () => visibleBodyText(html);

  // — Phone: the goal's number as visible text, in the page's own
  // call to action where one exists (the tel: link's text carries
  // the button's styling — the number a visitor reads, on the
  // button the brief asked for), else a contact line at the foot.
  if (asks.phone && !visible().replace(/\D/g, '').includes(asks.phone.digits)) {
    const telAnchor = /<a\b[^>]*href\s*=\s*(["'])tel:([^"']*)\1[^>]*>([\s\S]*?)<\/a>/i.exec(html);
    if (telAnchor && telAnchor[2].replace(/\D/g, '').includes(asks.phone.digits)) {
      const anchor = telAnchor[0];
      const cured = anchor.replace(/<\/a>\s*$/i, ' ' + asks.phone.raw + '</a>');
      html = html.replace(anchor, cured);
      cures.push('the goal names the phone number ' + asks.phone.raw + ' and the page carried it only where no visitor reads it; the system printed it in the page\'s call-to-action so it appears as visible text');
    } else {
      html = insertBeforeBodyEnd(html, '<p>Call to Order: <a href="tel:+1' + asks.phone.digits + '">' + asks.phone.raw + '</a></p>');
      cures.push('the goal names the phone number ' + asks.phone.raw + ' and the page did not show it; the system added a visible "Call to Order" line carrying the number');
    }
  }

  // — Address: the goal's own address as a visible line.
  if (asks.address) {
    const normalize = (s: string) => s.toLowerCase().replace(/[.,]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!normalize(visible()).includes(normalize(asks.address))) {
      html = insertBeforeBodyEnd(html, '<p>' + asks.address + '</p>');
      cures.push('the goal names the address ' + asks.address + ' and the page did not show it; the system printed the address in the page where a visitor can read it');
    }
  }

  // — Photo: the picture the goal asks for must SHOW.
  let heroInsertPath: string | null = null;
  const heroAlt = asks.photoAsk ? asks.photoAsk.replace(/^(?:a|an|the)\s+/i, '') : '';
  if (asks.photoAsk) {
    const allFiles = input.textFiles.map((f) => ({ path: f.path, content: f.path === entryPath ? html : (updatedFiles.get(f.path) ?? f.content) }));
    const referencedImages = referencedLocalTargets(allFiles)
      .filter((target) => isImagePath(target));
    const shownImages = referencedImages.filter((target) => input.deliveredPaths.has(target));
    const inlineArt = /<svg\b/i.test(html);
    // Drawn art satisfies the photo ask only when this job has no
    // creation capability to fail (no creationFailures map was
    // passed). When creation exists, art alone never closes the
    // ask: the cure names the hero path so the caller attempts a
    // real creation for it on this very turn.
    const artSatisfies = inlineArt && !input.creationFailures;
    if (!shownImages.length && !artSatisfies) {
      const dangling = referencedImages.filter((target) => !input.deliveredPaths.has(target));
      if (dangling.length) {
        // The page points at a picture that is not delivered:
        // drawn art takes its place — an <img> to that path becomes
        // the art block itself; a stylesheet url() to that path
        // becomes a drawn-art data URI. No reference is left
        // pointing at a file that will not exist. EXCEPT a path
        // whose creation was tried and FAILED: that reference is
        // left exactly as it stands, so the unresolved-reference
        // gate and the image-creation defect both name it — the
        // failure stays visible instead of being cured into a
        // pass with art in the photograph's place.
        for (const target of dangling) {
          if (input.creationFailures?.has(target)) continue;
          const inHtml = new RegExp('<img\\b[^>]*src\\s*=\\s*(["\'])' + escapeRegExp(target) + '\\1[^>]*>', 'i');
          if (inHtml.test(html)) {
            html = html.replace(inHtml, drawnHeroArt(input.goal, heroAlt));
            cures.push('the goal asks for a photo ("' + asks.photoAsk.slice(0, 90) + '") and the page referenced ' + target + ', which picture creation could not produce; the system placed drawn artwork in the page at that spot so the page is complete, and the job\'s record carries the swap');
          }
          for (const file of input.textFiles) {
            if (!/\.(?:css|scss)$/i.test(file.path)) continue;
            const content = updatedFiles.get(file.path) ?? file.content;
            const urlPattern = new RegExp('url\\(\\s*(["\']?)' + escapeRegExp(target) + '\\1\\s*\\)', 'gi');
            if (new RegExp(urlPattern.source, 'i').test(content)) {
              updatedFiles.set(file.path, content.replace(urlPattern, 'url("' + drawnArtDataUri(input.goal) + '")'));
              cures.push('the stylesheet referenced ' + target + ', which picture creation could not produce; the system replaced that background with drawn artwork so nothing on the page points at a missing file');
            }
          }
        }
      } else {
        // The page never references the picture at all: name the
        // path the caller must create (or, when creation fails,
        // the path whose insert becomes drawn art on the re-run).
        const dir = entryPath.includes('/') ? entryPath.slice(0, entryPath.lastIndexOf('/') + 1) : '';
        heroInsertPath = dir + 'hero.jpg';
      }
    }
  }

  if (html !== input.entryHtml) updatedFiles.set(entryPath, html);
  return { updatedFiles, cures, heroInsertPath, heroAlt };
}

/** Place the hero picture (or, when `artInstead` is set, the
 * drawn-art block) at the page's hero position: immediately after
 * the main heading, else at the top of the body. Used by the
 * executors to complete a cureGoalPage heroInsertPath round. */
export function insertHeroIntoPage(html: string, insert: { path: string; alt: string } | { artHtml: string }): string {
  const block = 'artHtml' in insert
    ? insert.artHtml
    : '<img src="' + insert.path + '" alt="' + insert.alt.replace(/"/g, '&quot;') + '">';
  const heading = /<\/h1\s*>/i.exec(html);
  if (heading) {
    const at = heading.index + heading[0].length;
    return html.slice(0, at) + '\n' + block + html.slice(at);
  }
  const body = /<body\b[^>]*>/i.exec(html);
  if (body) {
    const at = body.index + body[0].length;
    return html.slice(0, at) + '\n' + block + html.slice(at);
  }
  return block + '\n' + html;
}
