import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { generateImage } from '@/lib/ai/image-generator';

/**
 * Invicta customer media studio (Dec 27, 2026) — the customer's own
 * creations, starting with images.
 *
 * Generation rides the platform's existing service layer
 * (lib/ai/image-generator → aiGenerateImage, the configured image
 * providers) — no new provider machinery. Creations are recorded in
 * public.invicta_media_items (migration 20261227170000) with the
 * prompt and the serving provider, and surface in the customer's
 * Library next to their job deliverables.
 *
 * Bounds, stated plainly: creation requires the customer's existing
 * Invicta access (the route checks getInvictaAccess, the same
 * entitlement the jobs use) and is capped per customer per day
 * (MEDIA_DAILY_CAP) so a trial cannot turn into an unbounded
 * provider bill. Media carries no credit price today — a per-image
 * credit cost is a catalog decision for the owner, not something
 * this module invents.
 */

export interface InvictaMediaItem {
  id: string;
  kind: 'image';
  prompt: string;
  uri: string | null;
  provider: string | null;
  created_at: string;
}

export const MAX_MEDIA_PROMPT_LENGTH = 1000;
export const MEDIA_DAILY_CAP = 20;

const MEDIA_COLUMNS = 'id, kind, prompt, uri, provider, created_at';

type MediaRow = {
  id: string;
  kind: string;
  prompt: string;
  uri: string | null;
  provider: string | null;
  created_at: string;
};

function normalizeMediaItem(row: MediaRow): InvictaMediaItem {
  return {
    id: row.id,
    kind: 'image',
    prompt: row.prompt,
    uri: row.uri,
    provider: row.provider,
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

/**
 * Generate one image for the customer and record it. Throws a
 * customer-safe Error when the provider returns nothing usable —
 * a creation is only recorded when an image actually exists.
 */
export async function createInvictaImage(
  db: SupabaseClient<any>,
  userId: string,
  prompt: string,
): Promise<InvictaMediaItem> {
  const images = await generateImage(prompt);
  const image = images.find((candidate) => candidate.url || candidate.b64Json);
  if (!image) {
    throw new Error('The image service returned no image. Nothing was recorded; try again.');
  }
  const uri = image.url ?? `data:image/png;base64,${image.b64Json}`;
  const provider = process.env.AI_IMAGE_PROVIDER ?? null;
  const { data, error } = await db
    .from('invicta_media_items')
    .insert({ user_id: userId, kind: 'image', prompt, uri, provider, model: null })
    .select(MEDIA_COLUMNS)
    .single();
  if (error || !data) {
    throw new Error(`Invicta media could not be recorded: ${error?.message ?? 'unknown error'}`);
  }
  return normalizeMediaItem(data as MediaRow);
}
