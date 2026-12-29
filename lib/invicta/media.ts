import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { generateImage } from '@/lib/ai/image-generator';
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
 */
export async function createInvictaImageBytes(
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
