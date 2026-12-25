/**
 * Chunked website generation — the generation service beneath the
 * ai-generate route.
 *
 * The single-shot generation this replaces asked the owned CPU model
 * for a whole 4-8 page site in one turn (~5,212 estimated prompt tokens,
 * 10,000 completion tokens): ~554s of prefill + decode at the calibrated
 * CPU rates against a 270s provider clamp, so it died at the route
 * deadline on every run and no generated site ever landed. The dispatch
 * budget (lib/ai/providers/elevate.ts) now refuses that turn fast; this
 * service makes the job SUCCEED by breaking it into passes that fit:
 *
 *   Phase 1A  shell  — branding, contact, footer, SEO, navigation
 *   Phase 1B  plan   — the page list, each page with a brief excerpt
 *                      distilled from the customer's brief (the only
 *                      facts that page may use) and a section plan
 *   Phase 2   pages  — one call per page, carrying the page's excerpt
 *                      (~1,500 estimated prompt tokens, ~900 completion
 *                      tokens worst case), split into section groups
 *                      when a page cannot fit whole
 *   Assembly         — shell + per-page sections merged into the exact
 *                      payload shape the route's validation, design
 *                      and commit path already consumes
 *
 * Every pass is one ai.chat turn under the job's correlation id, so
 * paris_runtime_events shows job -> chunks -> assembly as real rows.
 * Chunk contents can be handed back via `completedChunks` to resume a
 * job without re-running (or re-billing) finished passes.
 */
import {
  ChunkedGenerationError,
  chunkFitTokens,
  estimateChunkPromptTokens,
  executeChunk,
  recordChunkedJobEvent,
  type ChunkOutcome,
  type ChunkRunContext,
  type ChunkSpec,
  type ChunkTurnRunner,
} from '@/lib/ai/chunked-generation';
import { elevateRequestTimeoutMs } from '@/lib/ai/providers/elevate';
import { PARIS_SYSTEM_IDENTITY } from '@/lib/ai/paris-identity';
import type { WebsiteDesignChoices } from './design-choices';

/**
 * The load-bearing design rules from the single-shot prompt, condensed
 * so they can ride in every chunk. The full prompt spent most of its
 * tokens re-stating these per call; the chunked passes share this one
 * statement of them.
 */
const SITE_DESIGN_RULES = `You are PARIS, a senior website strategist and designer inside Elevate Website Builder. Return ONLY valid JSON, no markdown fences, no commentary. Design a polished, specific website for this exact business — never a generic template. Art-direct each page like a human designer would: do not repeat the same hero layout, the same section sequence, or the same image treatment on every page — vary hero composition (split, cover, editorial) and section order from page to page, and alternate the image side in split editorial sections. Write in a specific human voice grounded in the supplied facts, concrete details over adjectives, so the finished site reads as designed for this one business, never as a generated template. Avoid filler phrases ("welcome to", "quality service", "your trusted partner", "solutions for you", "we are committed to excellence") and never invent statistics, testimonials, ratings, outcomes, prices, discounts, licenses, staff identities or other material claims. Never invent contact information, hours, destinations, social profiles or media URLs: copy contact details unchanged from the brief and omit what the brief does not supply. Use only these section types: hero, rich_text, features, services, products, gallery, image, video, faq, team, cta, contact_form, booking. Every page has an intentional hero, substantive sections and a contextual next-step CTA. For image-bearing sections set content.image to "" and include a descriptive content.imageBrief (subject, framing, mood, palette, orientation, alt-text intent); keep supplied image URLs unchanged. A contact page includes a contact_form whose fields include an email field named exactly "email" (field types: text, email, tel, textarea, select); never request passwords, SSNs, payment data or health records. Use internal links matching the generated page slugs.`;

const SHELL_SHAPE = `{"branding":{"primaryColor":"#hex","secondaryColor":"#hex","accentColor":"#hex","backgroundColor":"#hex","textColor":"#hex","logoText":"text","logoImage":"","tagline":"text"},"contact":{"email":"","phone":"","address":"","hours":[]},"footer":{"showLogo":false,"layout":"stacked","socialLinks":[],"showContactDetails":false,"linkGroups":[{"label":"Company","pageIds":["home"]}]},"seo":{"title":"text","description":"text","keywords":["text"]},"navigationGroups":[{"label":"Explore","pageIds":["home"]}]}`;

const PLAN_SHAPE = `{"pages":[{"id":"home","slug":"/","title":"Home","navLabel":"Home","showInNavigation":true,"seo":{"title":"text","description":"text","keywords":["text"]},"briefExcerpt":"distilled facts for this page, at most 80 words","sections":[{"type":"hero","purpose":"one line"}]}],"morePages":true}`;

const SECTION_SHAPES = `Section objects are {"type":..., "content":{...}, "settings":{...}}. Content shapes by type — hero: {"eyebrow","title","text","buttonText","buttonHref","image":"","introductionTitle":"","backdropImage":""} with settings {"align":"left","introductionPlacement":"in-hero","backdropPosition":"full","backdropOpacity":12}; rich_text: {"eyebrow","title","text","image":"","imageAlt":"","imageBrief","buttonText","buttonHref"} with settings {"layout":"split","imagePosition":"right"}; features: {"title","items":[{"title","description"}]}; services: {"title","items":[{"title","description","href"}]}; cta: {"title","text","buttonText","buttonHref"} (for a guided priority selector use settings {"layout":"choices"} and content {"title","text","choicesLabel","items":[{"label","description","href","buttonText"}],"buttonText","buttonHref"}); faq: {"title","items":[{"question","answer"}]}; gallery/image/video: {"title","image":"","imageAlt":"","imageBrief"}; team: {"title","items":[{"name","role","bio","image":""}]} — only people named in the brief; products: {"title","items":[{"name","description","href"}]} — only offerings named in the brief, prices only when the brief states them; booking: {"title","text","buttonText","buttonHref"}; contact_form: {"title":"Contact us","fields":[{"name":"name","label":"Name","type":"text","required":true},{"name":"email","label":"Email","type":"email","required":true},{"name":"message","label":"How can we help?","type":"textarea","required":true}]}.`;

export type SitePagePlan = {
  id: string;
  slug: string;
  title: string;
  navLabel?: string;
  showInNavigation?: boolean;
  seo?: { title?: string; description?: string; keywords?: string[] };
  briefExcerpt: string;
  sections: { type: string; purpose?: string }[];
};

export type ChunkedSiteGenerationInput = {
  /** The route's structured brief JSON (answers + design preferences). */
  structuredBrief: string;
  businessName: string;
  designPreferences: WebsiteDesignChoices;
  designDirection?: string | null;
  jobId?: string;
  signal?: AbortSignal;
  /** Injectable turn runner (tests). Defaults to aiChat. */
  runTurn?: ChunkTurnRunner;
  /** Contents of chunks already completed by an earlier run, by id. */
  completedChunks?: ReadonlyMap<string, string>;
  timeoutMs?: number;
  /** Async-job budget hook (see ChunkRunContext.shouldPause): the job
   * stops cleanly with CHUNK_PAUSED between chunks so a durable caller
   * can resume it in a later request. */
  shouldPause?: () => boolean;
  /** Checkpoint hook (see ChunkRunContext.onChunkComplete): fired the
   * moment each chunk's turn completes so the caller can persist it. */
  onChunkComplete?: (outcome: ChunkOutcome) => void | Promise<void>;
};

export type ChunkedSiteGenerationResult = {
  /** The assembled payload in the exact shape the route's downstream
   * validation/design/commit path consumes (the former single-shot
   * JSON: navigationGroups, contact, footer, branding, pages, seo).
   * Loosely typed for the same reason the single-shot JSON.parse was:
   * the route's validators and sanitizePages normalize it. */
  generated: Record<string, any> & { pages: any[] };
  jobId: string;
  /** Every chunk outcome, in execution order (split chunks carry
   * children). The ledger rows under the job's correlation id are the
   * durable copy of this tree. */
  chunks: ChunkOutcome[];
};

function cleanJson(content: string): Record<string, unknown> {
  const parsed = JSON.parse(content.replace(/```json?/gi, '').replace(/```/g, '').trim());
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Generation chunk did not return a JSON object');
  }
  return parsed as Record<string, unknown>;
}

function parsesAsJsonObject(content: string): boolean {
  try {
    cleanJson(content);
    return true;
  } catch {
    return false;
  }
}

/**
 * Normalize a plan chunk's content to {pages, morePages}, tolerating
 * the envelope variance a small instruct model produces around the
 * requested shape: the bare pages array at top level, or the plan
 * object nested one level down under a single wrapper key. Returns
 * null when no pages array exists in any of those envelopes — that is
 * a genuine validation failure. (Live evidence, Dec 25, 2026: three
 * consecutive Paul jobs died at plan-a validation on BOTH attempts
 * while shell/distill/page chunks passed; the strict single-envelope
 * check could not distinguish a shape miss from garbage, and the
 * content itself is not persisted anywhere it can be inspected.)
 */
export function planJsonFromContent(content: string): { pages: unknown[]; morePages: boolean } | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(content.replace(/```json?/gi, '').replace(/```/g, '').trim());
  } catch {
    return null;
  }
  const asPlan = (value: unknown): { pages: unknown[]; morePages: boolean } | null => {
    if (Array.isArray(value)) return { pages: value, morePages: false };
    if (!value || typeof value !== 'object') return null;
    const record = value as Record<string, unknown>;
    if (Array.isArray(record.pages)) {
      return { pages: record.pages, morePages: record.morePages === true };
    }
    return null;
  };
  const direct = asPlan(parsed);
  if (direct) return direct;
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
    for (const value of Object.values(parsed as Record<string, unknown>)) {
      // The nested envelope is a plan OBJECT one level down (e.g.
      // {"plan": {"pages": [...]}}). A bare array under an arbitrary
      // key is NOT a plan — {"sections": []} is a page fragment, and
      // accepting its array as an empty page list would wave a
      // non-plan through validation as a valid empty plan.
      if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
      const nested = asPlan(value);
      if (nested) return nested;
    }
  }
  return null;
}

function designSummary(input: ChunkedSiteGenerationInput): string {
  const prefs = input.designPreferences;
  return [
    `Template direction: ${input.designDirection || prefs.template}.`,
    `Hero layout: ${prefs.layout}. Density: ${prefs.density}. Image style: ${prefs.imageStyle}.`,
    'Honor these design preferences exactly.',
  ].join(' ');
}

function systemMessage(): { role: 'system'; content: string } {
  return { role: 'system', content: PARIS_SYSTEM_IDENTITY };
}

/**
 * Phase 0 — brief distillation. The shell and plan passes each carry the
 * full brief, so a brief past ~9,700 characters pushes their prompts past
 * the owned-CPU window (calibrated prefill + the 45s reserve inside a
 * 270s clamp) and the job dies with CHUNK_CANNOT_FIT before any turn
 * runs — the state every real generation attempt reached on 2026-12-24.
 * When the shell or plan pass cannot fit at its desired completion, the
 * brief is first distilled in slices that DO fit: each slice is
 * extracted to compact factual bullets (inventing nothing), and the
 * shell/plan passes then run against the digest. Contact and link facts
 * are additionally appended verbatim (deterministic regex extraction),
 * so nothing load-bearing depends on the model's copying. Page passes
 * are unaffected — they already run on per-page excerpts from the plan.
 */
const BRIEF_SLICE_CHARS = 9000;
const MIN_USEFUL_COMPLETION_TOKENS = 384;

function sliceBrief(brief: string, sliceChars: number = BRIEF_SLICE_CHARS): string[] {
  const paragraphs = brief.split(/\n{2,}/);
  const slices: string[] = [];
  let current = '';
  for (const paragraph of paragraphs) {
    if (current && current.length + paragraph.length + 2 > sliceChars) {
      slices.push(current);
      current = '';
    }
    if (paragraph.length > sliceChars) {
      for (let i = 0; i < paragraph.length; i += sliceChars) {
        if (current) {
          slices.push(current);
          current = '';
        }
        slices.push(paragraph.slice(i, i + sliceChars));
      }
      continue;
    }
    current = current ? `${current}\n\n${paragraph}` : paragraph;
  }
  if (current) slices.push(current);
  return slices.length ? slices : [brief];
}

function verbatimFactsTail(brief: string): string {
  const urls = [...new Set(brief.match(/https?:\/\/[^\s)"'\]]+/g) ?? [])];
  const emails = [...new Set(brief.match(/[\w.+-]+@[\w-]+\.[\w.]+/g) ?? [])];
  const phones = [...new Set(brief.match(/\(\d{3}\)\s?\d{3}-\d{4}/g) ?? [])];
  const lines = [
    ...urls.map((value) => `URL: ${value}`),
    ...emails.map((value) => `Email: ${value}`),
    ...phones.map((value) => `Phone: ${value}`),
  ];
  return lines.length
    ? `\n\nVERBATIM CONTACT AND LINK FACTS (copy exactly, never alter):\n${lines.join('\n')}`
    : '';
}

function distillChunkSpec(slice: string, index: number, total: number, pass = 1): ChunkSpec {
  return {
    id: pass > 1 ? `distill-p${pass}-${index + 1}` : `distill-${index + 1}`,
    desiredMaxTokens: 550,
    messages: [
      systemMessage(),
      {
        role: 'user',
        content: `Extract EVERY fact from this business brief excerpt (${index + 1} of ${total}) as compact bullet lines, one fact per line, so a website can be built from the bullets alone. Preserve verbatim: business and person names, program and service names, prices, deposits, schedules, addresses, phone numbers, email addresses, URLs, eligibility and funding statements, page-by-page content requirements, calls to action, and anything the brief says must or must never appear. Invent nothing and add no commentary. Return ONLY the bullet lines.\n\n${slice}`,
      },
    ],
  };
}

async function distillBriefIfNeeded(
  input: ChunkedSiteGenerationInput,
  ctx: ChunkRunContext,
  chunks: ChunkOutcome[],
): Promise<ChunkedSiteGenerationInput> {
  const minUseful = (spec: ChunkSpec) => spec.minMaxTokens ?? MIN_USEFUL_COMPLETION_TOKENS;
  const doomedFor = (candidate: ChunkedSiteGenerationInput) => {
    const shell = shellChunkSpec(candidate);
    const plan = planChunkSpec(candidate, 'a', [], 2);
    // The binding constraint is not plan-a: it is the LAST
    // continuation group, whose prompt carries the same brief PLUS
    // the list of every page planned before it. A digest sized to
    // pass plan-a alone can still leave plan-c a few tokens under
    // the minimum useful completion (live shape, Dec 25, 2026:
    // plan-c prompt 1760 tokens, fit 381 against a 384 floor, while
    // shell and plan-a both fit). Probe a continuation group
    // carrying a full already-planned list so distillation only
    // stops when every plan pass the loop can dispatch fits.
    const fullestPlanned = [
      { id: 'home', slug: '/' },
      { id: 'about', slug: '/about' },
      { id: 'leadership', slug: '/leadership' },
      { id: 'music-media', slug: '/music-media' },
      { id: 'services', slug: '/services' },
      { id: 'programs', slug: '/programs' },
      { id: 'contact', slug: '/contact' },
    ] as SitePagePlan[];
    const continuation = planChunkSpec(candidate, 'c', fullestPlanned);
    return (
      chunkFitTokens(shell.messages, ctx.timeoutMs) < minUseful(shell) ||
      chunkFitTokens(plan.messages, ctx.timeoutMs) < minUseful(plan) ||
      chunkFitTokens(continuation.messages, ctx.timeoutMs) < minUseful(continuation)
    );
  };
  if (!doomedFor(input)) return input;

  // Size the slices to the actual window: the largest candidate whose
  // distill pass still fits at the minimum useful completion. A later
  // pass over a shrinking digest also tries the digest's own length,
  // so a digest that fits in ONE distill turn is re-distilled whole
  // instead of being re-sliced into pieces whose returns come back at
  // full size. If even the smallest slice cannot fit, this window
  // refuses everything — fall through with the original brief so the
  // refusal names the shell chunk, as it did before distillation
  // existed.
  const sliceCharsFor = (textLength: number): number => {
    const candidates = [
      ...new Set([BRIEF_SLICE_CHARS, 6000, 4000, 2500, 1500, Math.min(textLength, BRIEF_SLICE_CHARS)]),
    ].sort((a, b) => b - a);
    for (const candidate of candidates) {
      const probe = distillChunkSpec('x'.repeat(candidate), 0, 1);
      if (chunkFitTokens(probe.messages, ctx.timeoutMs) >= minUseful(probe)) return candidate;
    }
    return 0;
  };
  if (!sliceCharsFor(input.structuredBrief.length)) return input;

  const runDistillPass = async (text: string, pass: number, sliceChars: number): Promise<string> => {
    const slices = sliceBrief(text, sliceChars);
    const parts: string[] = [];
    for (let i = 0; i < slices.length; i++) {
      // Chunk ids are namespaced per pass: a later distillation pass
      // re-slices DIFFERENT text, so reusing distill-1..N would make a
      // resumed run's checkpoint map hand back first-pass content for
      // second-pass slices (and vice versa) — silent brief corruption
      // on the durable-job path.
      const outcome = await executeChunk(distillChunkSpec(slices[i], i, slices.length, pass), ctx);
      chunks.push(outcome);
      if (!outcome.content) continue;
      // A turn's content is bounded by the completion allowance it
      // was dispatched with — the provider enforces that bound
      // itself, so a longer return is a runner artifact, and keeping
      // it would let the digest GROW across passes instead of
      // shrinking toward a size the shell and plan passes can carry.
      // Keep only the budgeted prefix, cut at a bullet-line boundary.
      // The kept prefix is also bounded by the slice itself: an
      // extraction can never be longer than the text it extracts
      // from, and a runner that answers a one-slice digest with a
      // full-size block would otherwise re-inflate the digest on
      // every later pass, no matter how small the digest had become.
      let content = outcome.content.trim();
      const budget = outcome.maxTokens;
      // The estimator counts a message at ceil(chars / 3) + 12, so a
      // return inside a `budget`-token allowance holds at most
      // (budget - 12) * 3 characters; anything longer is the runner
      // artifact described above, never a real provider return.
      const cap = Math.min(budget ? (budget - 12) * 3 : Number.POSITIVE_INFINITY, slices[i].length);
      if (content.length > cap) {
        const cut = content.lastIndexOf('\n', cap);
        content = content.slice(0, cut > 0 ? cut : cap).trim();
      }
      if (content) parts.push(content);
    }
    return parts.join('\n');
  };

  // Distill in passes until the shell and plan passes fit the digest —
  // not just once or twice: a verbose digest can need several passes,
  // and each pass is only useful while the text keeps shrinking. The
  // shrink check below is what keeps a pathological brief from
  // looping passes forever (a pass that stops shrinking ends the
  // loop); the pass ceiling is only a backstop, set high enough for
  // a stubborn digest whose returns stay near the per-turn cap —
  // four passes of that shape still left a digest whose plan-c sat
  // at 381 of the 384-token floor (Dec 25, 2026), and each further
  // pass shaves roughly one bullet line per slice, so the ceiling
  // leaves real headroom under the floor instead of a knife edge.
  // If the digest still does not fit after the last pass, the shell
  // chunk refuses with CHUNK_CANNOT_FIT and names itself, as before.
  let text = input.structuredBrief;
  let distilled = input;
  let best = input;
  for (let pass = 1; pass <= 12; pass += 1) {
    const sliceChars = sliceCharsFor(text.length);
    if (!sliceChars) break;
    const digest = await runDistillPass(text, pass, sliceChars);
    distilled = { ...input, structuredBrief: digest + verbatimFactsTail(input.structuredBrief) };
    // Keep the smallest digest the passes have produced: a pass
    // whose returns re-inflate the text (a runner answering a small
    // digest with a full-size block) must not replace a better
    // earlier digest — the passes exist to shrink the brief, and a
    // pass that did not shrink it has produced nothing worth using.
    if (distilled.structuredBrief.length < best.structuredBrief.length) best = distilled;
    if (!doomedFor(distilled)) return distilled;
    if (digest.length >= text.length) break;
    text = digest;
  }
  return best;
}

function shellChunkSpec(input: ChunkedSiteGenerationInput): ChunkSpec {
  return {
    id: 'shell',
    desiredMaxTokens: 550,
    validate: parsesAsJsonObject,
    messages: [
      systemMessage(),
      {
        role: 'user',
        content: `${SITE_DESIGN_RULES}\n\n${designSummary(input)}\n\nPHASE 1A — SITE SHELL. From the verified business brief below, return ONLY the site shell (branding, contact, footer, SEO, navigation groups) as JSON in exactly this shape — no pages, no sections:\n${SHELL_SHAPE}\n\nChoose a coherent color system with a distinctive point of view for this business rather than default blue/purple gradients. Keep the tagline specific to the brief. Brief:\n${input.structuredBrief}`,
      },
    ],
  };
}

function planChunkSpec(
  input: ChunkedSiteGenerationInput,
  part: 'a' | 'b' | 'c' | 'd' | 'e' | 'f' | 'g' | 'h',
  alreadyPlanned: SitePagePlan[],
  groupSize = 1,
): ChunkSpec {
  const scope =
    part === 'a'
      ? `Plan the FIRST group of pages: at most ${groupSize}, starting with Home (slug "/"). Set "morePages": true if this business needs more pages than this group, otherwise false.`
      : `Earlier groups already planned these pages: ${alreadyPlanned.map((page) => `${page.id} (${page.slug})`).join(', ') || 'none'}. Return exactly ${groupSize} page object${groupSize === 1 ? '' : 's'} in your "pages" array: the next page${groupSize === 1 ? '' : 's'} this business needs. Do NOT restate, repeat, or re-plan any already-planned page — not even Home; your first page must be a brand-new page that is not in the list above. Return an empty "pages" array if no more pages are needed.`;
  const spec: ChunkSpec = {
    id: `plan-${part}`,
    // Desired scales with the group at ~500 tokens per page, and the
    // default group is ONE page. Measured live from the failure
    // diagnostic (job 275791d6, Dec 25, 2026): the model's plan JSON
    // opens exactly in shape — {"pages":[{"id":"home",…,"seo":{… —
    // and is cut mid-document by the allowance. A single planned page
    // (id, slug, title, nav, SEO trio, an 80-word brief excerpt, 3-7
    // section purposes) measures ~450-500 tokens, so every earlier
    // sizing (800 flat for 4 pages, 490 for 2) truncated. One page per
    // turn at 500 always fits the dispatched allowance; the plan-b..h
    // continuation loop in generateSiteChunked picks up the rest.
    desiredMaxTokens: Math.max(MIN_USEFUL_COMPLETION_TOKENS, 500 * groupSize),
    validate: (content) => planJsonFromContent(content) !== null,
    messages: [
      systemMessage(),
      {
        role: 'user',
        content: `${SITE_DESIGN_RULES}\n\n${designSummary(input)}\n\nPHASE 1B — PAGE PLAN. From the verified business brief below, plan ONLY the pages this group asks for — the site totals 4-8 pages across groups, and later groups plan the rest; never create empty interior pages. If the brief names required pages, plan EVERY one across the groups: keep "morePages" true until all are planned. ${scope} For each page, "briefExcerpt" distills the facts from the brief that page cannot be written without — at most 40 words, inventing nothing. Plan 3-7 sections per page (Home 6-9), each with a one-line purpose. Return ONLY JSON in this shape:\n${PLAN_SHAPE}\n\nBrief:\n${input.structuredBrief}`,
      },
    ],
  };
  if (groupSize > 1 && part === 'a') {
    // Split seam (Dec 25, 2026): when this plan's desired completion
    // cannot fit the window, halve the GROUP (plan at most half the
    // pages per half) instead of relying on the generic page-section
    // split — a plan is a list of pages, not page sections, so its
    // halves must be page subsets whose {pages:[...]} objects the
    // caller merges. Live job fcfe7de0 died here: the unsplit plan-a
    // prompt left ~660 tokens at the production window, under its
    // 800 desired.
    //
    // First group only. The continuation groups are defined relative
    // to the earlier groups' choices ("the REMAINING pages"), so two
    // uncoordinated halves would each plan a complete remainder —
    // duplicating pages under variant slugs the caller's dedupe
    // cannot catch. The first group's halves share one frame (start
    // with Home, at most N pages) and overlap safely under slug
    // dedupe; continuation groups clamp to the fit instead.
    //
    // The seam also fires only when splitting can actually pay. A
    // plan split does not shrink the prompt (the brief dominates it
    // and rides in both halves); it buys a second window of decode
    // at the price of a second full prefill. When the prompt
    // dominates the window — a whole un-distilled brief — the
    // re-prefill costs more than the decode it rescues and the
    // halves inherit the parent's fit, so the chunk clamps to the
    // fit and runs whole. At the calibrated rates (27.538 prefill
    // tokens/s, 6.8096 decode tokens/s) the re-prefill costs
    // promptTokens / 27.538 seconds and the second turn buys
    // fit / 6.8096 seconds of decode; the seam requires the
    // re-prefill to cost under three quarters of that decode
    // (promptTokens < fit * 3.03).
    spec.split = () => {
      const windowMs = input.timeoutMs ?? elevateRequestTimeoutMs();
      const fit = chunkFitTokens(spec.messages, windowMs);
      // A split buys a second decode window at the price of a second
      // full prefill. When one window already holds the minimum
      // useful completion of BOTH halves (2x the floor), the parent
      // can produce its plan in a single turn and the seam's cost
      // buys nothing — run the parent clamped instead. Below that,
      // neither half could be written whole in the parent's window,
      // so the split is the only way the plan gets written at all.
      if (fit >= 2 * (spec.minMaxTokens ?? MIN_USEFUL_COMPLETION_TOKENS)) return null;
      if (estimateChunkPromptTokens(spec.messages) >= fit * 3) return null;
      const half = Math.ceil(groupSize / 2);
      const children = [
        planChunkSpec(input, part, alreadyPlanned, half),
        planChunkSpec(input, part, alreadyPlanned, groupSize - half),
      ];
      // Name the halves from THIS spec's id as it stands at split
      // time, so a half that splits again nests under its own id
      // (plan-a:g1:g1) instead of re-issuing plan-a:g1 and colliding
      // with its parent's other half in a resumed run's checkpoint
      // map (the first seam named children from `part` alone).
      children.forEach((child, index) => {
        child.id = `${spec.id}:g${index + 1}`;
      });
      return children;
    };
  }
  return spec;
}

function normalizePagePlan(raw: unknown, index: number): SitePagePlan | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const page = raw as Record<string, unknown>;
  const slug = typeof page.slug === 'string' && page.slug.trim() ? page.slug.trim() : index === 0 ? '/' : `/page-${index + 1}`;
  const title = typeof page.title === 'string' && page.title.trim() ? page.title.trim() : slug === '/' ? 'Home' : slug.replace(/\//g, ' ').trim();
  const id = typeof page.id === 'string' && page.id.trim() ? page.id.trim() : slug === '/' ? 'home' : slug.replace(/^\//, '').replace(/\//g, '-') || `page-${index + 1}`;
  const sections = Array.isArray(page.sections)
    ? page.sections
        .filter((section): section is Record<string, unknown> => !!section && typeof section === 'object' && !Array.isArray(section))
        .map((section) => ({
          type: typeof section.type === 'string' ? section.type : 'rich_text',
          ...(typeof section.purpose === 'string' ? { purpose: section.purpose } : {}),
        }))
    : [];
  return {
    id,
    slug,
    title,
    ...(typeof page.navLabel === 'string' ? { navLabel: page.navLabel } : {}),
    ...(typeof page.showInNavigation === 'boolean' ? { showInNavigation: page.showInNavigation } : {}),
    ...(page.seo && typeof page.seo === 'object' && !Array.isArray(page.seo) ? { seo: page.seo as SitePagePlan['seo'] } : {}),
    briefExcerpt: typeof page.briefExcerpt === 'string' ? page.briefExcerpt : '',
    sections,
  };
}

/** The chunk spec that writes one planned page. Exported for tests. */
export function buildPageChunkSpec(
  input: ChunkedSiteGenerationInput,
  shell: Record<string, unknown>,
  page: SitePagePlan,
  sitePages: SitePagePlan[] = [],
): ChunkSpec {
  const shellCompact = JSON.stringify({ branding: shell.branding ?? {}, contact: shell.contact ?? {} });
  const writeSections = (sections: SitePagePlan['sections']): string =>
    `Write ONLY these sections of the page, in this order: ${JSON.stringify(sections.map((section) => section.type))}.`;
  // The page writer must know the whole site map: without it, it
  // invents internal links to pages that do not exist and the
  // assembled draft fails validation (live job 582b0cff, Dec 25,
  // 2026: links to /customer-service-training, /culinary-arts,
  // /orientation, /services#… on a 3-page site). Ground every
  // internal link in the planned slugs.
  const siteMap = sitePages.length
    ? `\n\nSite pages — these slugs are the ONLY internal link targets allowed: ${sitePages.map((p) => `${p.slug} (${p.title})`).join(', ')}. Link internally ONLY to these slugs (a section link or button href that starts with "/" must be exactly one of them); every other link must be a full external URL copied unchanged from the brief.`
    : '';
  const baseContent = (scope: string) =>
    `${SITE_DESIGN_RULES}\n\n${designSummary(input)}\n\nPHASE 2 — WRITE ONE PAGE. ${scope} Return ONLY JSON: {"sections":[...]} with every requested section written in full, in order. ${SECTION_SHAPES}\n\nUse the site shell for brand voice and contact facts, and the page plan's brief excerpt as your only source of facts.${siteMap}\n\nSite shell: ${shellCompact}\n\nPage plan: ${JSON.stringify(page)}`;
  const specFor = (sections: SitePagePlan['sections'], suffix: string, desired: number): ChunkSpec => ({
    id: `page:${page.id}${suffix}`,
    desiredMaxTokens: desired,
    // A page's finest seam is one section, and one section written in
    // full (a hero, a rich_text block) fits in ~256 completion
    // tokens — less than the generic generation floor. Declaring the
    // smaller minimum keeps tight windows usable: the section groups
    // clamp at the fit instead of refusing a window that can in fact
    // write the page section by section.
    minMaxTokens: 256,
    validate: (content) => {
      if (!parsesAsJsonObject(content)) return false;
      return Array.isArray(cleanJson(content).sections);
    },
    messages: [systemMessage(), { role: 'user', content: baseContent(writeSections(sections)) }],
    split:
      sections.length >= 2
        ? () => {
            const half = Math.ceil(sections.length / 2);
            return [
              specFor(sections.slice(0, half), `${suffix}:g1`, 650),
              specFor(sections.slice(half), `${suffix}:g2`, 650),
            ];
          }
        : undefined,
  });
  return specFor(page.sections, '', 1000);
}

/** Flatten a plan chunk outcome (direct or split into page-group
 * halves, possibly nested) into its partial {pages:[...]} objects, in
 * plan order. A split outcome's intermediate halves carry no content
 * of their own, so the walk must recurse to the leaves — reading one
 * level only was the fcfe7de0 failure mode: every model turn
 * succeeded, the halves' contents sat one level deeper than the
 * caller looked, and the job died with "Page plan chunk returned no
 * content". */
export function planPartsFromOutcome(outcome: ChunkOutcome): Record<string, unknown>[] {
  if (outcome.children) {
    return outcome.children.flatMap((child) => planPartsFromOutcome(child));
  }
  if (!outcome.content) return [];
  const plan = planJsonFromContent(outcome.content);
  return plan ? [plan as unknown as Record<string, unknown>] : [];
}

/** Flatten a page chunk outcome (direct or split into section groups)
 * into the page's sections, in plan order. Exported for tests. */
export function sectionsFromOutcome(outcome: ChunkOutcome): unknown[] {
  if (outcome.children) {
    return outcome.children.flatMap((child) => sectionsFromOutcome(child));
  }
  if (!outcome.content) return [];
  const parsed = cleanJson(outcome.content);
  return Array.isArray(parsed.sections) ? parsed.sections : [];
}

async function defaultTurnRunner(input: {
  messages: { role: 'system' | 'user' | 'assistant'; content: string }[];
  maxTokens: number;
  correlationId: string;
  signal?: AbortSignal;
}): Promise<{ content: string }> {
  const { aiChat } = await import('@/lib/ai/ai-service');
  const result = await aiChat({
    messages: input.messages,
    maxTokens: input.maxTokens,
    temperature: 0.5,
    correlationId: input.correlationId,
    signal: input.signal,
  });
  return { content: result.content ?? '' };
}

export async function generateSiteChunked(
  input: ChunkedSiteGenerationInput,
): Promise<ChunkedSiteGenerationResult> {
  const jobId = input.jobId ?? `sitegen:${Date.now().toString(36)}`;
  const ctx: ChunkRunContext = {
    jobId,
    runTurn: input.runTurn ?? defaultTurnRunner,
    signal: input.signal,
    completedChunks: input.completedChunks,
    timeoutMs: input.timeoutMs,
    shouldPause: input.shouldPause,
    onChunkComplete: input.onChunkComplete,
  };
  const startedAt = Date.now();
  const chunks: ChunkOutcome[] = [];
  await recordChunkedJobEvent(jobId, 'started', 0);
  try {
    // Phase 0 — distill the brief first when the shell/plan passes
    // cannot fit it whole inside the owned-CPU window.
    input = await distillBriefIfNeeded(input, ctx, chunks);
    // Phase 1A — shell.
    const shellOutcome = await executeChunk(shellChunkSpec(input), ctx);
    chunks.push(shellOutcome);
    if (!shellOutcome.content) throw new Error('Site shell chunk returned no content');
    const shell = cleanJson(shellOutcome.content);

    // Phase 1B — page plan, first group here; continuation groups
    // (plan-b/c/d) run in the loop below while more pages are needed.
    // The first group asks for TWO pages: that is what arms the split
    // seam in planChunkSpec (groupSize > 1), so a window too tight for
    // the pair splits plan-a into page halves the merge below reads,
    // instead of the chunk dying whole. At a roomy window the seam's
    // own prompt-dominance guard declines and plan-a runs as one turn.
    let planAOutcome = await executeChunk(planChunkSpec(input, 'a', [], 2), ctx);
    chunks.push(planAOutcome);
    if (!planAOutcome.content) {
      // A split outcome carries children instead of content: plan-a
      // split into page-group halves when its desired completion
      // could not fit the window, and each leaf half returns a
      // partial {pages:[...]} object. Merge the leaves back into one
      // plan (later half wins on morePages — it planned last).
      const planParts = planPartsFromOutcome(planAOutcome);
      if (!planParts.length) throw new Error('Page plan chunk returned no content');
      const mergedPlan: Record<string, unknown> = { pages: [] as unknown[], morePages: false };
      for (const part of planParts) {
        if (Array.isArray(part.pages)) (mergedPlan.pages as unknown[]).push(...part.pages);
        if (typeof part.morePages === 'boolean') mergedPlan.morePages = part.morePages;
      }
      planAOutcome = { ...planAOutcome, content: JSON.stringify(mergedPlan) };
    }
    const planA = planJsonFromContent(planAOutcome.content) ?? { pages: [] as unknown[], morePages: false };
    const pages: SitePagePlan[] = [];
    const seenSlugs = new Set<string>();
    const addPages = (raw: unknown) => {
      if (!Array.isArray(raw)) return;
      for (const item of raw) {
        const plan = normalizePagePlan(item, pages.length);
        if (!plan || seenSlugs.has(plan.slug)) continue;
        seenSlugs.add(plan.slug);
        pages.push(plan);
      }
    };
    addPages(planA.pages);
    // Continuation groups: plan-a covers the first page; while the
    // plan says more pages are needed (and the 8-page ceiling is not
    // reached), keep asking for the next page — plan-b, plan-c, …
    // One page per group keeps each plan JSON inside the dispatched
    // completion allowance; the loop is what lets a 7-page site plan
    // completely instead of truncating inside one oversized plan turn.
    const continuationParts = ['b', 'c', 'd', 'e', 'f', 'g', 'h'] as const;
    let morePages = planA.morePages === true;
    for (const planPart of continuationParts) {
      if (!morePages || pages.length >= 8) break;
      const outcome = await executeChunk(planChunkSpec(input, planPart, pages), ctx);
      chunks.push(outcome);
      let partJson: { pages: unknown[]; morePages: boolean } | Record<string, unknown> | null = null;
      if (outcome.content) partJson = planJsonFromContent(outcome.content);
      else if (outcome.children?.length) {
        const merged: Record<string, unknown> = { pages: [] as unknown[], morePages: false };
        for (const childJson of planPartsFromOutcome(outcome)) {
          if (Array.isArray(childJson.pages)) (merged.pages as unknown[]).push(...childJson.pages);
          if (typeof childJson.morePages === 'boolean') merged.morePages = childJson.morePages;
        }
        partJson = merged;
      }
      if (!partJson) break;
      const before = pages.length;
      addPages(partJson.pages);
      morePages = (partJson.morePages === true || pages.length < 4) && pages.length > before;
    }
    if (!pages.length) {
      throw new ChunkedGenerationError(
        'CHUNK_FAILED',
        `Chunked site generation job ${jobId} produced an empty page plan`,
        'plan-a',
      );
    }

    // Phase 2 — one chunk per page (split into section groups when a
    // page cannot fit whole), assembled in plan order.
    const generatedPages: unknown[] = [];
    for (const page of pages) {
      const outcome = await executeChunk(buildPageChunkSpec(input, shell, page, pages), ctx);
      chunks.push(outcome);
      generatedPages.push({
        id: page.id,
        slug: page.slug,
        title: page.title,
        navLabel: page.navLabel ?? page.title,
        showInNavigation: page.showInNavigation !== false,
        ...(page.seo ? { seo: page.seo } : {}),
        sections: sectionsFromOutcome(outcome),
      });
    }

    // The shell is written BEFORE the plan exists, so its footer and
    // navigation link groups name page ids it can only guess — and
    // the assembled draft then fails validation with
    // invalid_link_group when the plan chose different ids (live job
    // 57f5c9a9, Dec 25, 2026: a complete, link-clean draft died on
    // this). Reconcile deterministically at assembly: keep only ids
    // the plan actually produced; a group left empty falls back to
    // the full planned set; a group without a label is dropped.
    const plannedIds = pages.map((page) => page.id);
    const reconcileGroups = (groups: unknown): unknown => {
      if (!Array.isArray(groups)) return groups;
      return groups
        .filter((g): g is Record<string, unknown> => !!g && typeof g === 'object' && !Array.isArray(g) && typeof g.label === 'string' && g.label.trim().length > 0)
        .map((g) => {
          const kept = Array.isArray(g.pageIds) ? g.pageIds.filter((id) => typeof id === 'string' && plannedIds.includes(id)) : [];
          return { ...g, pageIds: kept.length ? kept : [...plannedIds] };
        });
    };
    const shellFooter = (shell.footer && typeof shell.footer === 'object' && !Array.isArray(shell.footer))
      ? { ...(shell.footer as Record<string, unknown>), linkGroups: reconcileGroups((shell.footer as Record<string, unknown>).linkGroups) }
      : shell.footer;
    const generated: ChunkedSiteGenerationResult['generated'] = {
      navigationGroups: reconcileGroups(shell.navigationGroups) as typeof shell.navigationGroups,
      contact: shell.contact,
      footer: shellFooter as typeof shell.footer,
      branding: shell.branding,
      seo: shell.seo,
      pages: generatedPages,
    };
    await recordChunkedJobEvent(jobId, 'assembled', Date.now() - startedAt);
    await recordChunkedJobEvent(jobId, 'completed', Date.now() - startedAt);
    return { generated, jobId, chunks };
  } catch (error) {
    if (error instanceof ChunkedGenerationError && error.code === 'CHUNK_PAUSED') {
      // A budget pause is not a failure: the durable caller resumes
      // from the checkpointed chunks. Record it as still running.
      await recordChunkedJobEvent(jobId, 'paused', Date.now() - startedAt);
      throw error;
    }
    await recordChunkedJobEvent(jobId, 'failed', Date.now() - startedAt, error);
    throw error;
  }
}
