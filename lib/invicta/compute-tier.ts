import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { appSubscriptionUpgradeUrl } from '@/lib/apps/sync-subscription';
import { getInvictaAccess, type InvictaAccess } from './access';
import { INVICTA_APP_SLUG } from './plans';

/**
 * Compute-tier gate (owner rule, Dec 28, 2026, 11:51 PM ET): the
 * GPU tier is a paying-customer capability. On free, trial, and
 * standard standing the GPU does not start at all — customer Studio
 * and chat jobs route to the standard (CPU) tier only, and heavy
 * generation (picture creation today; video generation when it
 * lands) is not offered. The GPU starts when the customer is on a
 * paying tier: any ACTIVE paid Invicta subscription (Personal, Pro,
 * or Business). Pay-as-you-go credit standing is not a subscription
 * and does not wake the GPU either — the platform never burns GPU
 * or paid-generation cost on load no subscription covers.
 *
 * This module is the one place the rule is read, mirroring
 * lib/invicta/take-away.ts. Every customer compute seam gates on
 * it: the model adapter's tier selection (customer-model-adapter),
 * picture creation inside Studio jobs (customer-platform-store),
 * and the media studio (apps/marketing media route). Platform
 * admins operate the platform itself and are not customer-gated.
 * The crew (PARIS) never passes through here either, and NOT as a
 * byproduct: the crew is the house-operations lane
 * (OWNED_MODEL_LANES.HOUSE_OPERATIONS in
 * lib/ai/providers/owned-model-config.mjs) — it serves the website
 * itself, holds no subscription, is not a customer, and this gate
 * can never classify or starve it. This rule governs CUSTOMER
 * load only.
 *
 * Drawn art is not generation: inline SVG/CSS art inside a page a
 * standard-tier job builds costs no GPU and no image-provider
 * call, and stays available on every tier.
 */
export const INVICTA_GPU_PLAN_SLUGS: readonly string[] = [
  'invicta-personal',
  'invicta-pro',
  'invicta-business',
];

export type InvictaComputeTier = 'gpu' | 'cpu';

export interface InvictaComputeGate {
  /** The tier customer load for this account may request: 'gpu' only when gpuEligible. */
  tier: InvictaComputeTier;
  /** True when an active paid subscription (or platform admin standing) entitles this account to the GPU tier. */
  gpuEligible: boolean;
  /**
   * Heavy generation — picture creation, and video generation when
   * it lands — is the same paid capability as the GPU tier: it is
   * offered only where gpuEligible is true. On any other standing
   * the product does not present it as available (the surface shows
   * the upgrade door instead, per the product's upgrade-prompt
   * pattern); it never fails mid-job and never dead-ends.
   */
  mediaGenerationAllowed: boolean;
  plan: string;
  status: string;
  isAdmin: boolean;
  upgradeUrl: string;
}

export function invictaComputeGateForAccess(access: InvictaAccess): InvictaComputeGate {
  const gpuEligible =
    access.isAdmin ||
    (access.status === 'active' && INVICTA_GPU_PLAN_SLUGS.includes(access.plan));
  return {
    tier: gpuEligible ? 'gpu' : 'cpu',
    gpuEligible,
    mediaGenerationAllowed: gpuEligible,
    plan: access.plan,
    status: access.status,
    isAdmin: access.isAdmin,
    upgradeUrl:
      access.upgradeUrl ??
      appSubscriptionUpgradeUrl(INVICTA_APP_SLUG, 'gpu-tier-requires-paid-plan'),
  };
}

export async function getInvictaComputeGate(
  db: SupabaseClient<any>,
  userId: string,
): Promise<InvictaComputeGate> {
  return invictaComputeGateForAccess(await getInvictaAccess(userId, db));
}

/** The gate's answer when generation is refused on a non-paid standing: a call to action, never a dead end. */
export const INVICTA_MEDIA_GENERATION_UPGRADE_CTA = {
  error: 'MEDIA_GENERATION_REQUIRES_PAID_PLAN',
  message:
    'Creating pictures with Invicta comes with a paid plan — Personal, Pro, or Business. On the free trial your pages are built with drawn artwork instead. Upgrade to have Invicta create pictures for you; everything you have built stays right here.',
} as const;
