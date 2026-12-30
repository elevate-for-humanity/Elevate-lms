import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { generateImage } from '@/lib/ai/image-generator';
import { PexelsClient } from '@/lib/studio/media-acquisition/pexels-client';
import { INVICTA_CREDIT_COSTS } from './credit-policy';
import { debitInvictaCredits } from './credits';
import { evaluateInvictaGradeUpgrade } from './grade-upgrade';

/**
 * Invicta customer media studio (Dec 27, 2026) — the customer's own
 * creations, starting with images.
 *
 * Plan gate (owner rule, Dec 28, 2026): generation is a paid-plan
 * capability. This primitive stays standing-blind on purpose — the
 * gate is read at the doors that call it (the media route and the
 * Studio job seam in customer-platform-store) through
 * lib/invicta/compute-tier.ts, so a non-paid standing never reaches
 * here and never fails mid-job.
 *
 * Generation rides the platform's existing service layer
 * (lib/ai/image-generator → aiGenerateImage, the configured image
 * providers) — no new provider machinery. Creations are recorded in
 * public.invicta_media_items (migration 20261227170000) with the
 * prompt and the serving provider, and surface in the customer's
 * Library next to their job deliverables.
 *
 * Metering (owner ruling Dec 27, 2026: "Charge credits past 20
 * images a day"): the first MEDIA_DAILY_INCLUDED images per customer
 * per day ride the customer's existing Invicta access (the route
 * checks getInvictaAccess, the same entitlement the jobs use). Image
 * MEDIA_DAILY_INCLUDED + 1 and beyond are charged
 * INVICTA_CREDIT_COSTS.media_image credits each, through the same
 * consume_app_credits ledger path job credits debit through
 * (lib/invicta/credits.ts → debitInvictaCredits) — no parallel
 * system. The charge lands ONLY on a successful generation: a
 * provider failure is never charged and never recorded, and when the
 * debit itself cannot be taken (insufficient balance or the credit
 * service is down) the generated image is not delivered or recorded
 * either — the customer is never charged for an image they did not
 * receive, and never receives a metered image they were not charged
 * for. The charge is written on the media item itself
 * (credits_charged, migration 20261227190000) as the receipt, and the
 * ledger row carries it into the customer's balance/usage surfaces.
 * Platform admins are not metered, mirroring the job gate. There is
 * no longer a hard daily cap: past the included allowance the
 * customer's credit balance is the bound.
 */

export interface InvictaMediaItem {
  id: string;
  kind: 'image';
  prompt: string;
  uri: string | null;
  provider: string | null;
  /** Credits charged for this creation (0 while inside the daily included allowance). */
  credits_charged: number;
  created_at: string;
}

export const MAX_MEDIA_PROMPT_LENGTH = 1000;
/** Images per customer per day included with the customer's plan/trial. */
export const MEDIA_DAILY_INCLUDED = 20;

const MEDIA_COLUMNS = 'id, kind, prompt, uri, provider, credits_charged, created_at';

type MediaRow = {
  id: string;
  kind: string;
  prompt: string;
  uri: string | null;
  provider: string | null;
  credits_charged: number | null;
  created_at: string;
};

function normalizeMediaItem(row: MediaRow): InvictaMediaItem {
  return {
    id: row.id,
    kind: 'image',
    prompt: row.prompt,
    uri: row.uri,
    provider: row.provider,
    credits_charged: typeof row.credits_charged === 'number' ? row.credits_charged : 0,
    created_at: row.created_at,
  };
}

/** Validate untrusted media input (route). Throws a customer-safe Error. */
export function validateInvictaImagePrompt(input: Record<string, unknown>): string {
  const prompt = typeof input.prompt === 'string' ? input.prompt.trim() : '';
  if (prompt.length < 3) throw new Error('Describe the image you want, in a few words at least.');
  if (prompt.length > MAX_MEDIA_PROMPT_LENGTH) {
    throw new Error(`That description is too long (max ${MAX_MEDIA_PROMPT_LENGTH} characters).`);
  }
  return prompt;
}

/**
 * The metering decision for the customer's next image, from how many
 * they have already created today. Pure — the boundary the owner
 * ruled: creations 1..MEDIA_DAILY_INCLUDED are included, every
 * creation after that costs INVICTA_CREDIT_COSTS.media_image.
 */
export function mediaImageCharge(todayCount: number): { included: boolean; credits: number } {
  if (todayCount < MEDIA_DAILY_INCLUDED) {
    return { included: true, credits: 0 };
  }
  return { included: false, credits: INVICTA_CREDIT_COSTS.media_image };
}

export async function listInvictaMediaItems(
  db: SupabaseClient<any>,
  userId: string,
  limit = 60,
): Promise<InvictaMediaItem[]> {
  const { data, error } = await db
    .from('invicta_media_items')
    .select(MEDIA_COLUMNS)
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(limit);
  if (error) {
    throw new Error(`Invicta media could not be loaded: ${error.message}`);
  }
  return ((data ?? []) as MediaRow[]).map(normalizeMediaItem);
}

export async function countInvictaMediaToday(
  db: SupabaseClient<any>,
  userId: string,
): Promise<number> {
  const startOfDay = new Date();
  startOfDay.setUTCHours(0, 0, 0, 0);
  const { count, error } = await db
    .from('invicta_media_items')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', userId)
    .gte('created_at', startOfDay.toISOString());
  if (error) {
    throw new Error(`Invicta media count could not be loaded: ${error.message}`);
  }
  return count ?? 0;
}

export type CreateInvictaImageResult =
  | {
      ok: true;
      item: InvictaMediaItem;
      /** Credits actually debited for this creation (0 when included or admin). */
      charged: number;
      /** Wallet balance after the debit (null when nothing was debited). */
      balance: number | null;
    }
  | {
      ok: false;
      code: 'insufficient_credits' | 'credit_service_unavailable';
      error: string;
      balance: number | null;
    };

/**
 * Generate one image for the customer and record it.
 *
 * Generation failure throws a customer-safe Error — nothing is
 * recorded and nothing is charged. When the creation is metered
 * (past the daily included allowance) and the customer is not an
 * admin, the credit debit is taken through debitInvictaCredits only
 * AFTER the image exists; if the debit cannot be taken, the result
 * is a named refusal and the image is neither recorded nor returned.
 */
export async function createInvictaImage(
  db: SupabaseClient<any>,
  userId: string,
  prompt: string,
  options?: { metered?: boolean; isAdmin?: boolean },
): Promise<CreateInvictaImageResult> {
  const images = await generateImage(prompt);
  const image = images.find((candidate) => candidate.url || candidate.b64Json);
  if (!image) {
    throw new Error('The image service returned no image. Nothing was recorded or charged; try again.');
  }

  let charged = 0;
  let balance: number | null = null;
  if (options?.metered && !options?.isAdmin) {
    const cost = INVICTA_CREDIT_COSTS.media_image;
    let debit: { success: boolean; balance: number };
    try {
      debit = await debitInvictaCredits(db, {
        userId,
        credits: cost,
        operation: 'media_image',
      });
    } catch {
      return {
        ok: false,
        code: 'credit_service_unavailable',
        error: 'Invicta credit check is temporarily unavailable. The image was not saved and no credits were charged.',
        balance: null,
      };
    }
    if (!debit.success) {
      return {
        ok: false,
        code: 'insufficient_credits',
        error: `That image costs ${cost} credit past your ${MEDIA_DAILY_INCLUDED} included images today, and your balance is too low. The image was not saved and no credits were charged.`,
        balance: debit.balance,
      };
    }
    charged = cost;
    balance = debit.balance;

    // Addendum Section 3 seam, mirroring job-gate.ts: the debit just
    // landed in the ledger, so evaluate the grade ceiling now.
    // Evaluation must never fail work that was already paid for and
    // debited, so its errors are swallowed; the next successful debit
    // re-evaluates.
    try {
      await evaluateInvictaGradeUpgrade(db, userId);
    } catch {
      // Ceiling evaluation is deferred to the next debit; the creation stands.
    }
  }

  const uri = image.url ?? `data:image/png;base64,${image.b64Json}`;
  const provider = process.env.AI_IMAGE_PROVIDER ?? null;
  const { data, error } = await db
    .from('invicta_media_items')
    .insert({ user_id: userId, kind: 'image', prompt, uri, provider, model: null, credits_charged: charged })
    .select(MEDIA_COLUMNS)
    .single();
  if (error || !data) {
    throw new Error(`Invicta media could not be recorded: ${error?.message ?? 'unknown error'}`);
  }
  return { ok: true, item: normalizeMediaItem(data as MediaRow), charged, balance };
}

/**
 * Create one image and return its BYTES, for builders that must
 * deliver the picture inside a package (Studio platform jobs via
 * lib/invicta/asset-provisioning.ts, the Website Builder's picture
 * pipeline). This is the same creation as createInvictaImage —
 * same provider, same metering (the daily included allowance,
 * then INVICTA_CREDIT_COSTS.media_image per image through the
 * credit ledger, charged only on success, recorded on the media
 * item) — with the delivered form resolved to bytes immediately,
 * because a provider URL is temporary and a package must contain
 * the picture itself. A metered refusal (insufficient balance /
 * credit service down) throws, so the caller's correction loop
 * can name it; nothing is charged for an image not delivered.
 * When generation itself fails, the licensed-stock fallback
 * (licensedStockImageBytes, below) is tried before the throw —
 * the owner's fallback order: generation, licensed stock, then a
 * named failure naming both.
 */
export async function createInvictaImageBytes(
  db: SupabaseClient<any>,
  userId: string,
  prompt: string,
  options?: { isAdmin?: boolean },
): Promise<{ bytes: Buffer; contentType: string; creditsCharged: number; item: InvictaMediaItem }> {
  try {
    return await generateInvictaImageBytes(db, userId, prompt, options);
  } catch (cause) {
    // The owner's fallback order (Dec 30, 2026): when generation
    // itself cannot produce the picture, licensed stock is tried
    // BEFORE any drawn-art substitution — a real photograph from
    // the platform's licensed channels (Pexels today; Envato joins
    // this same slot when its session is restored) over artwork
    // the system draws. Only when generation AND stock both fail
    // does this seam throw, and the thrown error names both
    // failures, so the caller's job record carries the failure
    // instead of a silent swap.
    return await licensedStockImageBytes(db, userId, prompt, cause);
  }
}

async function generateInvictaImageBytes(
  db: SupabaseClient<any>,
  userId: string,
  prompt: string,
  options?: { isAdmin?: boolean },
): Promise<{ bytes: Buffer; contentType: string; creditsCharged: number; item: InvictaMediaItem }> {
  const todayCount = options?.isAdmin ? 0 : await countInvictaMediaToday(db, userId);
  const charge = mediaImageCharge(todayCount);
  const result = await createInvictaImage(db, userId, prompt, {
    metered: !charge.included && !options?.isAdmin,
    isAdmin: options?.isAdmin,
  });
  if (result.ok === false) throw new Error(`INVICTA_IMAGE_CREATION_REFUSED:${result.code}`);
  const uri = result.item.uri ?? '';
  if (uri.startsWith('data:')) {
    const match = /^data:([^;,]+)?(;base64)?,([\s\S]*)$/.exec(uri);
    if (!match) throw new Error('INVICTA_IMAGE_CREATION_EMPTY');
    const bytes = match[2]
      ? Buffer.from(match[3], 'base64')
      : Buffer.from(decodeURIComponent(match[3]), 'utf8');
    if (!bytes.length) throw new Error('INVICTA_IMAGE_CREATION_EMPTY');
    return { bytes, contentType: match[1] || 'image/png', creditsCharged: result.charged, item: result.item };
  }
  const response = await fetch(uri);
  if (!response.ok) throw new Error('INVICTA_IMAGE_CREATION_EMPTY');
  const bytes = Buffer.from(await response.arrayBuffer());
  if (!bytes.length) throw new Error('INVICTA_IMAGE_CREATION_EMPTY');
  return {
    bytes,
    contentType: response.headers.get('content-type')?.split(';')[0] || 'image/png',
    creditsCharged: result.charged,
    item: result.item,
  };
}

/** The licensed-stock search query for a creation prompt. The
 * provisioning prompts are built as "Photograph for a customer's
 * page: <subject>. Context from the customer's own brief: <goal>"
 * (lib/invicta/asset-provisioning.ts) — the stock search wants the
 * subject, not the scaffolding. Free-form prompts are trimmed to
 * their first words. Pure and deterministic. */
export function stockQueryFromPrompt(prompt: string): string {
  let query = prompt.replace(/^photograph for a customer's page:\s*/i, '');
  const contextAt = query.toLowerCase().indexOf('context from');
  if (contextAt > 0) query = query.slice(0, contextAt);
  query = query
    .replace(/^(?:a\s+|an\s+|the\s+)?(?:hero\s+)?(?:photo|photograph|picture|image)(?:\s+of)?\s+/i, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[.;]+$/g, '');
  if (query.length > 80) query = query.split(' ').slice(0, 8).join(' ');
  return query || 'small business';
}

/**
 * The licensed-stock fallback for createInvictaImageBytes (owner's
 * fallback order, Dec 30, 2026): generation first, licensed stock
 * second, a named failure last — drawn art is never substituted
 * inside this seam. The stock channel is the platform's own
 * licensed-media acquisition (Pexels, whose key is live; the
 * Envato channel joins this same slot when its session is
 * restored — lib/studio/media-acquisition). A stock photo is a
 * REAL photograph: it is recorded on the customer's media item as
 * licensed stock with its source and creator named, charged 0
 * credits (the platform pays no per-image creation cost for it,
 * and the customer is never charged for a creation that did not
 * happen). When stock cannot supply a photo either, the thrown
 * error names BOTH failures so the job's record carries the whole
 * truth.
 */
async function licensedStockImageBytes(
  db: SupabaseClient<any>,
  userId: string,
  prompt: string,
  generationCause: unknown,
): Promise<{ bytes: Buffer; contentType: string; creditsCharged: number; item: InvictaMediaItem }> {
  const generationReason = (generationCause instanceof Error ? generationCause.message : String(generationCause)).slice(0, 160);
  let stockReason = 'licensed stock was not attempted';
  try {
    const client = new PexelsClient();
    const query = stockQueryFromPrompt(prompt);
    const candidates = await client.searchPhotos(query, 5);
    const candidate = candidates[0];
    if (!candidate) {
      stockReason = 'no licensed stock photo matched "' + query + '"';
    } else {
      const downloaded = await client.download(candidate);
      if (!downloaded.bytes.byteLength) {
        stockReason = 'the licensed stock download was empty';
      } else {
        const record =
          'Licensed stock photo (Pexels) — "' + (candidate.title || query) + '"' +
          (candidate.creatorName ? ' by ' + candidate.creatorName : '') +
          ' — ' + candidate.itemUrl +
          ' — supplied because image creation failed (' + generationReason + '). Original prompt: ' + prompt;
        const { data, error } = await db
          .from('invicta_media_items')
          .insert({ user_id: userId, kind: 'image', prompt: record.slice(0, 1000), uri: candidate.itemUrl, provider: 'pexels', model: null, credits_charged: 0 })
          .select(MEDIA_COLUMNS)
          .single();
        if (error || !data) throw new Error('the licensed stock photo could not be recorded');
        return {
          bytes: Buffer.from(downloaded.bytes),
          contentType: downloaded.mimeType,
          creditsCharged: 0,
          item: normalizeMediaItem(data as MediaRow),
        };
      }
    }
  } catch (cause) {
    stockReason = (cause instanceof Error ? cause.message : String(cause)).slice(0, 160);
  }
  throw new Error('image creation failed: ' + generationReason + '; licensed stock fallback also failed: ' + stockReason);
}
