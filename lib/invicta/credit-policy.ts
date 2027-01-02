/**
 * Invicta credit policy — the metering rules for studio work.
 *
 * Grounding (Invicta implementation plan, Dec 23, 2026): a credit has a
 * $1 face value and a standard autonomous job costs 2 credits. The
 * Invicta free trial mirrors the platform's proven 14-day app-trial
 * window and grants its credits through the ledger-writing trial
 * wallet RPC — never as a bare balance.
 *
 * TWO PURSES (owner ruling, Dec 28, 2026): credits live in two
 * separate purses that never pool — REGULAR credits (Studio jobs
 * and everything else) and WORK credits, the Browser's own purse,
 * spent only when the Browser goes outside the app and works for
 * the customer. The trial grant splits across them: 20 regular +
 * 5 work (the old single 25-credit grant, divided by her ruling).
 */

export const INVICTA_TRIAL = {
  days: 14,
  /** Regular-purse trial grant (Studio jobs and everything else). */
  credits: 20,
  /** Work-purse trial grant — the Browser's own free trial. */
  workCredits: 5,
} as const;

export const INVICTA_CREDIT_COSTS = {
  /** One PARIS-led autonomous studio job (plan creation + execution). */
  studio_job: 2,
  /**
   * One metered image generation in the media studio, past the daily
   * included allowance (lib/invicta/media.ts: the first
   * MEDIA_DAILY_INCLUDED images per customer per day ride the plan;
   * image 21+ is charged at this rate — owner ruling Dec 27, 2026:
   * "Charge credits past 20 images a day").
   *
   * Rate precedent (the owner sets prices; this is the closest
   * existing one, not an invention): INVICTA_MODEL_RATES
   * (lib/invicta/model-catalog.ts) prices the lightest metered work
   * the platform sells — a light studio job — at 1 credit, and its
   * derivation floors every rate at max(1, …): 1 credit is the
   * smallest amount this credit system ever charges for a generation
   * action. A single image generation is one provider call, at or
   * below a light studio job's work, so it takes that floor rate.
   * (The Website Builder's image_generation: 40 is a different credit
   * currency — builder trial credits, 500-credit wallet — and was
   * checked and rejected as the price source for Invicta credits.)
   */
  media_image: 1,
  /**
   * One Browser session (the Browser is the customer name for the
   * transacting browser tier, owner naming Dec 28, 2026) — longer-
   * running than a studio job (sustained browser session + guidance
   * loop ≈ 2–3× a studio job's serving cost); rate CONFIRMED by
   * Elizabeth Dec 26, 2026 (proposed Dec 24 at this figure; she sets
   * prices — the DB catalog remains the price source, and this file
   * holds credit costs as it already does for studio_job). Charged
   * to the WORK purse only (owner ruling, Dec 28, 2026): the trial
   * grants 5 work credits for the Browser, and when they run out
   * the Browser stops — regular credits are never spent here, and
   * chat and Studio work are never stopped by an empty work purse.
   */
  browser_job: 5,
} as const;

/**
 * The zero-work-credit buy prompt (owner ruling, Dec 28, 2026): when
 * the work purse runs out, the customer is prompted to buy more work
 * credits — a plain call to action, never a dead end. The Browser
 * stops; the regular purse and the chatbot are never touched by an
 * empty work purse. The destination is the pack surface — the Invicta
 * store page where credit packs are sold (the same URL shape as
 * appSubscriptionUpgradeUrl(INVICTA_APP_SLUG, 'work-credits')). The
 * work-credit packs themselves landed the same day (owner rulings,
 * Dec 28, 2026, 10:07–10:09 ET): three store products at her premium
 * prices with the autopay deal, fulfilled to the work purse —
 * lib/invicta/work-packs.ts.
 */
export const INVICTA_WORK_CREDITS_BUY_CTA = {
  /** Machine code the surfaces key the buy prompt's action on. */
  code: 'WORK_CREDITS_USED_UP',
  /** The button's words — a plain call to action, nothing cute. */
  label: 'Buy work credits',
  /** The pack surface: the Invicta store page, where credit packs are sold. */
  url: '/store/apps/invicta?reason=work-credits',
  message:
    'Your Browser work credits are used up. Buy more work credits to keep using the Browser — your regular credits and the chatbot are not affected.',
} as const;

/**
 * The regular-purse counterpart of the work-credit buy prompt (owner
 * ruling, Dec 28, 2026 — the two purses never pool, so a refusal must
 * name the purse that is actually exhausted): when the REGULAR purse
 * cannot cover a Studio job, the customer is offered REGULAR credit
 * packs — never work credits. The destination is the same store page
 * with the regular-credits reason, so the store banner and the pack
 * shelf both speak about the regular purse.
 */
export const INVICTA_REGULAR_CREDITS_BUY_CTA = {
  /** Machine code the surfaces key the buy prompt's action on. */
  code: 'REGULAR_CREDITS_USED_UP',
  /** The button's words — a plain call to action, nothing cute. */
  label: 'Buy credits',
  /** The pack surface: the Invicta store page's regular credit packs. */
  url: '/store/apps/invicta?reason=credits',
  message:
    'Your Invicta credits are used up. Buy more credits to keep building — your Browser work credits are a separate purse and are not affected.',
} as const;

/** The two Invicta credit purses (owner ruling, Dec 28, 2026). */
export type InvictaCreditPurse = 'regular' | 'work';

/**
 * The buy call to action for an INSUFFICIENT_CREDITS job refusal,
 * keyed on the purse the refusal names. Server admissions carry the
 * purse (and the matching store URL) on the refusal itself; the work
 * purse is chosen ONLY when the refusal says so — a Browser refusal
 * always carries it explicitly. Everything else is a regular-purse
 * refusal and offers regular credit packs: the Studio is the default
 * surface, and defaulting to work credits sent regular-purse
 * customers to the wrong shelf (trial-wall defect, Dec 28, 2026).
 */
export function invictaInsufficientCreditsCta(input: {
  purse?: string | null;
  upgradeUrl?: string | null;
}): { href: string; label: string } {
  const carriedUrl =
    typeof input.upgradeUrl === 'string' && input.upgradeUrl ? input.upgradeUrl : null;
  if (input.purse === 'work') {
    return { href: carriedUrl ?? INVICTA_WORK_CREDITS_BUY_CTA.url, label: INVICTA_WORK_CREDITS_BUY_CTA.label };
  }
  return { href: carriedUrl ?? INVICTA_REGULAR_CREDITS_BUY_CTA.url, label: INVICTA_REGULAR_CREDITS_BUY_CTA.label };
}

export type InvictaCreditOperation = keyof typeof INVICTA_CREDIT_COSTS;
