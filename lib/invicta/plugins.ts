import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { syncIndividualAppSubscription } from '@/lib/apps/sync-subscription';
import { getWebsiteBuilderAccess } from '@/lib/apps/website-builder-access';
import { WEBSITE_BUILDER_CREDIT_COSTS } from '@/lib/apps/website-builder-credit-policy';
import { INVICTA_APP_SLUG } from './plans';

/**
 * Invicta plugins — Elizabeth's model (Dec 25, 2026), enforced here
 * server-side; the Studio's Plugins tab only renders what this module
 * decides.
 *
 *  1. CATALOG VISIBLE TO EVERYONE. Every Invicta customer can read the
 *     plugin list — names, what each does, and the plan it requires —
 *     so the list itself shows a basic-plan customer what upgrading
 *     gets.
 *  2. PER-PLUGIN MINIMUM TIER. Each plugin carries a minimum Invicta
 *     plan, assigned by weight (heavier build/compute → higher tier).
 *     The Website Builder sits on the top current tier, Invicta
 *     Business, because it carries heavier coding. Trial, use, and the
 *     subscription doorway open only when the customer's plan meets
 *     that plugin's tier. A downgrade below the tier re-locks use;
 *     outputs the customer already made stay theirs.
 *  3. TRIAL = A FREE-CREDIT ALLOWANCE. On a qualifying plan, a plugin
 *     can be tried for free with a defined, limited allowance of the
 *     plugin app's own trial credits. Trial use draws from that
 *     allowance — never from the customer's paid Invicta balance.
 *  4. CONTINUATION = SUBSCRIPTION ONLY. When the allowance is used up
 *     (or the trial window ends), the only way to keep using the
 *     plugin is its own subscription on its own product site. There
 *     are NO ongoing in-app credit draws for plugins beyond the trial
 *     allowance. Core Invicta jobs keep running on credits exactly as
 *     before — this module governs plugins only.
 *
 * The trial record lives in public.invicta_plugin_trials (migration
 * 20261225223000). The credits themselves live in the plugin app's
 * existing trial wallet (user_app_credit_wallets /
 * user_app_credit_ledger under the plugin's own app_slug): the grant
 * goes through ensure_app_trial_wallet with the plugin allowance, and
 * every draw is a ledger row written by the plugin app's own
 * machinery. This module never moves a balance directly.
 */

/** Invicta plan tiers: 0 = no paid plan, 1 = Personal, 2 = Pro, 3 = Business. */
export type InvictaTier = 0 | 1 | 2 | 3;

const PLAN_TIERS: Record<string, InvictaTier> = {
  'invicta-personal': 1,
  'invicta-pro': 2,
  'invicta-business': 3,
};

export const INVICTA_TIER_PLAN_SLUGS: Record<number, string> = {
  1: 'invicta-personal',
  2: 'invicta-pro',
  3: 'invicta-business',
};

export const INVICTA_TIER_PLAN_NAMES: Record<number, string> = {
  1: 'Invicta Personal',
  2: 'Invicta Pro',
  3: 'Invicta Business',
};

export function invictaTierForPlan(plan: string | null | undefined): InvictaTier {
  if (!plan) return 0;
  return PLAN_TIERS[plan] ?? 0;
}

export type PluginAvailability = 'live' | 'packaging' | 'in-development';

export interface InvictaPlugin {
  slug: string;
  name: string;
  blurb: string;
  /** Minimum Invicta tier that unlocks this plugin's doors. */
  minTier: 2 | 3;
  /** The per-user app this plugin fronts (its own subscription product). */
  appSlug: string;
  /**
   * Free-credit trial allowance, in the plugin app's own credit units.
   * Only meaningful for 'live' plugins; Elizabeth sets/adjusts these.
   */
  trialAllowanceCredits: number;
  /** The plugin's primary in-app action and its allowance draw, when live. */
  primaryAction: { operation: string; label: string; credits: number } | null;
  availability: PluginAvailability;
  /** The plugin's own product site — the subscription doorway. */
  productHref: string;
  /** The full tool itself, for customers who hold it. */
  appHref: string;
}

export const WEBSITE_BUILDER_PLUGIN_SLUG = 'website-builder';

export const INVICTA_PLUGINS: InvictaPlugin[] = [
  {
    slug: WEBSITE_BUILDER_PLUGIN_SLUG,
    name: 'Website Builder',
    blurb:
      'Describe your business and PARIS builds you a complete, premium website — pages, photos, and copy — that you own and can keep editing in the full Website Builder.',
    // Top tier by weight: full site generation is the heaviest coding
    // the platform does for a customer (Elizabeth's assignment).
    minTier: 3,
    appSlug: 'website-builder',
    // One full AI website generation (60 builder trial credits — the
    // builder's own published cost for initial_site_generation).
    trialAllowanceCredits: WEBSITE_BUILDER_CREDIT_COSTS.initial_site_generation,
    primaryAction: {
      operation: 'initial_site_generation',
      label: 'Generate my website',
      credits: WEBSITE_BUILDER_CREDIT_COSTS.initial_site_generation,
    },
    availability: 'live',
    productHref: '/store/apps/website-builder',
    appHref: '/apps/website-builder',
  },
  {
    slug: 'course-builder',
    name: 'Course Builder',
    blurb:
      'Build complete, premium courses — lessons, media, and assessments — in your own Course Builder workspace, ready to deliver to your learners.',
    minTier: 2,
    appSlug: 'course-builder',
    trialAllowanceCredits: 0,
    primaryAction: null,
    availability: 'packaging',
    productHref: '/store/course-builder',
    appHref: '/apps/course-builder',
  },
  {
    slug: 'grants',
    name: 'Grants Discovery',
    blurb:
      'Find grants that fit, track deadlines, and run your applications in one workspace built for grant writers and small nonprofits.',
    minTier: 2,
    appSlug: 'grants',
    trialAllowanceCredits: 0,
    primaryAction: null,
    availability: 'packaging',
    productHref: '/store/apps/grants',
    appHref: '/apps/grants',
  },
  {
    slug: 'sam-gov',
    name: 'SAM.gov Manager',
    blurb:
      'Keep your SAM.gov registration, renewals, and compliance documents organized in one workspace, with reminders before anything lapses.',
    minTier: 2,
    appSlug: 'sam-gov',
    trialAllowanceCredits: 0,
    primaryAction: null,
    availability: 'packaging',
    productHref: '/store/apps/sam-gov',
    appHref: '/apps/sam-gov',
  },
  {
    slug: 'video-studio',
    name: 'Commercial & Reel Video',
    blurb:
      'Commercials and reels produced by the same video pipeline that makes Elevate\u2019s own course and ad films. In development — it joins this catalog when the customer surface is ready.',
    // Heaviest compute on the platform after full site generation.
    minTier: 3,
    appSlug: 'video-studio',
    trialAllowanceCredits: 0,
    primaryAction: null,
    availability: 'in-development',
    productHref: '',
    appHref: '',
  },
];

export function getInvictaPlugin(slug: string): InvictaPlugin | null {
  return INVICTA_PLUGINS.find((plugin) => plugin.slug === slug) ?? null;
}

export interface InvictaCustomerTier {
  tier: InvictaTier;
  planSlug: string | null;
  isAdmin: boolean;
}

/**
 * The customer's Invicta tier, from the canonical subscription row.
 * Only an ACTIVE paid Invicta subscription confers a tier: the
 * Invicta free trial is not a plan, and an expired/inactive plan
 * confers nothing — which is what makes a downgrade re-lock plugin
 * use. Platform admins operate at the top tier, matching every other
 * gate on the platform.
 */
export async function getInvictaCustomerTier(
  userId: string,
  supabase: SupabaseClient<any>,
): Promise<InvictaCustomerTier> {
  const { data: profile } = await supabase
    .from('profiles')
    .select('role')
    .eq('id', userId)
    .maybeSingle();

  if (profile?.role === 'admin' || profile?.role === 'super_admin') {
    return { tier: 3, planSlug: INVICTA_TIER_PLAN_SLUGS[3], isAdmin: true };
  }

  const subscription = await syncIndividualAppSubscription(userId, INVICTA_APP_SLUG, supabase);
  if (!subscription || String(subscription.status || '') !== 'active') {
    return { tier: 0, planSlug: null, isAdmin: false };
  }
  const planSlug = String(subscription.plan || '') || null;
  return { tier: invictaTierForPlan(planSlug), planSlug, isAdmin: false };
}

export type PluginTrialStatus =
  | 'not_started'
  | 'active'
  | 'exhausted'
  | 'ended'
  | 'subscribed'
  | 'unavailable';

export interface PluginTrialState {
  status: PluginTrialStatus;
  allowanceCredits: number;
  usedCredits: number;
  remainingCredits: number;
  trialEndsAt: string | null;
}

export interface PluginState {
  plugin: InvictaPlugin;
  requiredTier: number;
  requiredPlanName: string;
  unlocked: boolean;
  trial: PluginTrialState | null;
}

type PluginTrialRow = {
  user_id: string;
  plugin_slug: string;
  app_slug: string;
  allowance_credits: number;
  granted_credits: number;
  status: string;
  started_at: string;
};

async function getPluginTrialRow(
  db: SupabaseClient<any>,
  userId: string,
  pluginSlug: string,
): Promise<PluginTrialRow | null> {
  const { data } = await db
    .from('invicta_plugin_trials')
    .select('user_id, plugin_slug, app_slug, allowance_credits, granted_credits, status, started_at')
    .eq('user_id', userId)
    .eq('plugin_slug', pluginSlug)
    .maybeSingle();
  return (data as PluginTrialRow | null) ?? null;
}

async function getAppWalletBalance(
  db: SupabaseClient<any>,
  userId: string,
  appSlug: string,
): Promise<number | null> {
  const { data } = await db
    .from('user_app_credit_wallets')
    .select('balance')
    .eq('user_id', userId)
    .eq('app_slug', appSlug)
    .maybeSingle();
  return typeof data?.balance === 'number' ? data.balance : null;
}

/** Trial draws = the plugin app's own ledger debits since the trial opened. */
async function getPluginTrialUsedCredits(
  db: SupabaseClient<any>,
  userId: string,
  appSlug: string,
  sinceIso: string,
): Promise<number> {
  const { data } = await db
    .from('user_app_credit_ledger')
    .select('credits_delta')
    .eq('user_id', userId)
    .eq('app_slug', appSlug)
    .lt('credits_delta', 0)
    .gte('created_at', sinceIso);
  return (data ?? []).reduce((total: number, row: { credits_delta: number | string | null }) => {
    const delta = Number(row.credits_delta ?? 0);
    return delta < 0 ? total - delta : total;
  }, 0);
}

async function resolveWebsiteBuilderTrialState(
  db: SupabaseClient<any>,
  supabase: SupabaseClient<any>,
  userId: string,
  plugin: InvictaPlugin,
): Promise<PluginTrialState> {
  const subscription = await syncIndividualAppSubscription(userId, plugin.appSlug, supabase);
  if (subscription && String(subscription.status || '') === 'active') {
    return {
      status: 'subscribed',
      allowanceCredits: 0,
      usedCredits: 0,
      remainingCredits: 0,
      trialEndsAt: null,
    };
  }

  const row = await getPluginTrialRow(db, userId, plugin.slug);
  if (!row) {
    return {
      status: 'not_started',
      allowanceCredits: plugin.trialAllowanceCredits,
      usedCredits: 0,
      remainingCredits: plugin.trialAllowanceCredits,
      trialEndsAt: null,
    };
  }

  const trialEndsAt = subscription?.trial_ends_at ? String(subscription.trial_ends_at) : null;
  const [usedCredits, balance] = await Promise.all([
    getPluginTrialUsedCredits(db, userId, plugin.appSlug, row.started_at),
    getAppWalletBalance(db, userId, plugin.appSlug),
  ]);
  const allowanceRemaining = Math.max(0, row.allowance_credits - usedCredits);
  const remainingCredits = Math.max(0, Math.min(allowanceRemaining, balance ?? 0));

  // The builder's own gate is authoritative for the trial window: once
  // it stops allowing trial work (window closed), the plugin trial has
  // ended even if allowance remains — continuation is the subscription.
  const access = await getWebsiteBuilderAccess(userId, supabase);
  if (!access.allowed && !access.isAdmin) {
    return {
      status: 'ended',
      allowanceCredits: row.allowance_credits,
      usedCredits,
      remainingCredits,
      trialEndsAt,
    };
  }
  if (remainingCredits <= 0) {
    return {
      status: 'exhausted',
      allowanceCredits: row.allowance_credits,
      usedCredits,
      remainingCredits: 0,
      trialEndsAt,
    };
  }
  return {
    status: 'active',
    allowanceCredits: row.allowance_credits,
    usedCredits,
    remainingCredits,
    trialEndsAt,
  };
}

/**
 * The full plugin catalog with this customer's state on every entry.
 * Reading the catalog is never tier-gated — only the doors are.
 */
export async function getInvictaPluginStates(
  db: SupabaseClient<any>,
  supabase: SupabaseClient<any>,
  userId: string,
): Promise<{ customer: InvictaCustomerTier; plugins: PluginState[] }> {
  const customer = await getInvictaCustomerTier(userId, supabase);
  const plugins: PluginState[] = [];
  for (const plugin of INVICTA_PLUGINS) {
    const unlocked = customer.tier >= plugin.minTier;
    let trial: PluginTrialState | null = null;
    if (plugin.availability === 'live' && plugin.slug === WEBSITE_BUILDER_PLUGIN_SLUG) {
      trial = await resolveWebsiteBuilderTrialState(db, supabase, userId, plugin);
    }
    plugins.push({
      plugin,
      requiredTier: plugin.minTier,
      requiredPlanName: INVICTA_TIER_PLAN_NAMES[plugin.minTier] ?? '',
      unlocked,
      trial,
    });
  }
  return { customer, plugins };
}

export type StartPluginTrialResult =
  | {
      ok: true;
      state: PluginState;
      // The repo tsconfig runs with strictNullChecks off, which
      // disables discriminant narrowing (see lib/invicta/job-gate.ts)
      // — the denial fields are declared as always-undefined on the
      // success variant so call sites can read them off the union.
      code?: undefined;
      message?: undefined;
      requiredPlanName?: undefined;
      upgradeUrl?: undefined;
      subscriptionUrl?: undefined;
    }
  | {
      ok: false;
      state?: undefined;
      code: 'PLAN_TIER_REQUIRED' | 'PLUGIN_NOT_LIVE' | 'ALREADY_SUBSCRIBED' | 'TRIAL_UNAVAILABLE';
      message: string;
      requiredPlanName?: string;
      upgradeUrl?: string;
      subscriptionUrl?: string;
    };

const PLUGIN_TRIAL_DAYS = 14;

/**
 * Open the Website Builder plugin trial for a qualifying customer.
 * Creates the builder's own 14-day trial subscription (the same row
 * the builder's own start-trial flow creates) and grants the plugin
 * allowance into the builder's trial wallet through
 * ensure_app_trial_wallet — the platform's anti-double-grant wallet:
 * if the wallet already exists, nothing more is granted and the
 * allowance becomes the balance already there.
 */
export async function startWebsiteBuilderPluginTrial(
  db: SupabaseClient<any>,
  supabase: SupabaseClient<any>,
  userId: string,
): Promise<StartPluginTrialResult> {
  const plugin = getInvictaPlugin(WEBSITE_BUILDER_PLUGIN_SLUG);
  if (!plugin || plugin.availability !== 'live' || !plugin.primaryAction) {
    return { ok: false, code: 'PLUGIN_NOT_LIVE', message: 'This plugin is not open yet.' };
  }

  const customer = await getInvictaCustomerTier(userId, supabase);
  if (customer.tier < plugin.minTier) {
    return {
      ok: false,
      code: 'PLAN_TIER_REQUIRED',
      message: `${plugin.name} is included with ${INVICTA_TIER_PLAN_NAMES[plugin.minTier]}. Upgrade your Invicta plan to start its free trial.`,
      requiredPlanName: INVICTA_TIER_PLAN_NAMES[plugin.minTier],
      upgradeUrl: `/store/apps/${INVICTA_APP_SLUG}`,
    };
  }

  const existing = await getPluginTrialRow(db, userId, plugin.slug);
  if (existing) {
    const { plugins } = await getInvictaPluginStates(db, supabase, userId);
    const state = plugins.find((entry) => entry.plugin.slug === plugin.slug);
    if (state) return { ok: true, state };
    return { ok: false, code: 'TRIAL_UNAVAILABLE', message: 'Your plugin trial could not be loaded.' };
  }

  const builderSubscription = await syncIndividualAppSubscription(userId, plugin.appSlug, supabase);
  if (builderSubscription && String(builderSubscription.status || '') === 'active') {
    return {
      ok: false,
      code: 'ALREADY_SUBSCRIBED',
      message: `You already have the full ${plugin.name} — open it any time.`,
      subscriptionUrl: plugin.appHref,
    };
  }

  const balanceBefore = await getAppWalletBalance(db, userId, plugin.appSlug);

  if (!builderSubscription) {
    const now = new Date();
    const trialEndsAt = new Date(now);
    trialEndsAt.setDate(trialEndsAt.getDate() + PLUGIN_TRIAL_DAYS);
    const { error: insertError } = await db.from('user_app_subscriptions').insert({
      user_id: userId,
      app_slug: plugin.appSlug,
      plan: 'starter',
      status: 'trial',
      trial_ends_at: trialEndsAt.toISOString(),
      current_period_start: now.toISOString(),
      current_period_end: trialEndsAt.toISOString(),
    });
    if (insertError) {
      return {
        ok: false,
        code: 'TRIAL_UNAVAILABLE',
        message: 'The plugin trial could not be started. Please try again.',
      };
    }
  }

  const { data: ensuredBalance, error: walletError } = await db.rpc('ensure_app_trial_wallet', {
    p_user_id: userId,
    p_app_slug: plugin.appSlug,
    p_trial_credits: plugin.trialAllowanceCredits,
  });
  if (walletError) {
    return {
      ok: false,
      code: 'TRIAL_UNAVAILABLE',
      message: 'The plugin trial wallet could not be opened. Please try again.',
    };
  }
  const balanceAfter = typeof ensuredBalance === 'number' ? ensuredBalance : Number(ensuredBalance ?? 0);
  const granted = Math.max(0, balanceAfter - (balanceBefore ?? 0));
  // The allowance is what the trial may draw: the plugin grant when the
  // wallet was fresh, or the balance already there when it was not —
  // never more than the wallet actually holds.
  const allowance = balanceBefore === null ? balanceAfter : Math.min(plugin.trialAllowanceCredits + granted, balanceAfter);

  const { error: trialError } = await db.from('invicta_plugin_trials').insert({
    user_id: userId,
    plugin_slug: plugin.slug,
    app_slug: plugin.appSlug,
    allowance_credits: allowance,
    granted_credits: granted,
    invicta_plan_slug: customer.planSlug,
    status: 'active',
  });
  if (trialError) {
    return {
      ok: false,
      code: 'TRIAL_UNAVAILABLE',
      message: 'Your plugin trial could not be recorded. Please try again.',
    };
  }

  const { plugins } = await getInvictaPluginStates(db, supabase, userId);
  const state = plugins.find((entry) => entry.plugin.slug === plugin.slug);
  if (!state) {
    return { ok: false, code: 'TRIAL_UNAVAILABLE', message: 'Your plugin trial could not be loaded.' };
  }
  return { ok: true, state };
}

export type PluginGenerationGate =
  | {
      ok: true;
      state: PluginState;
      // strictNullChecks is off repo-wide (see StartPluginTrialResult):
      // denial fields ride the success variant as always-undefined.
      httpStatus?: undefined;
      code?: undefined;
      message?: undefined;
      upgradeUrl?: undefined;
      subscriptionUrl?: undefined;
    }
  | {
      ok: false;
      state?: undefined;
      httpStatus: number;
      code:
        | 'PLAN_TIER_REQUIRED'
        | 'TRIAL_NOT_STARTED'
        | 'TRIAL_ALLOWANCE_EXHAUSTED'
        | 'TRIAL_ENDED'
        | 'ALREADY_SUBSCRIBED';
      message: string;
      upgradeUrl?: string;
      subscriptionUrl?: string;
    };

/**
 * The server-side gate every Website Builder plugin generation must
 * pass: qualifying Invicta tier, a started plugin trial, and enough
 * trial allowance left for one generation. The debit itself happens
 * inside the builder's own atomic commit — this gate only decides
 * whether the plugin door is open.
 */
export async function authorizeWebsiteBuilderPluginGeneration(
  db: SupabaseClient<any>,
  supabase: SupabaseClient<any>,
  userId: string,
): Promise<PluginGenerationGate> {
  const plugin = getInvictaPlugin(WEBSITE_BUILDER_PLUGIN_SLUG);
  if (!plugin || !plugin.primaryAction) {
    return {
      ok: false,
      httpStatus: 409,
      code: 'TRIAL_NOT_STARTED',
      message: 'This plugin is not open yet.',
    };
  }
  const { customer, plugins } = await getInvictaPluginStates(db, supabase, userId);
  const state = plugins.find((entry) => entry.plugin.slug === plugin.slug);
  if (!state) {
    return {
      ok: false,
      httpStatus: 409,
      code: 'TRIAL_NOT_STARTED',
      message: 'This plugin is not open yet.',
    };
  }
  if (customer.tier < plugin.minTier) {
    return {
      ok: false,
      httpStatus: 403,
      code: 'PLAN_TIER_REQUIRED',
      message: `${plugin.name} is included with ${INVICTA_TIER_PLAN_NAMES[plugin.minTier]}. Upgrade your Invicta plan to use it.`,
      upgradeUrl: `/store/apps/${INVICTA_APP_SLUG}`,
    };
  }
  const trial = state.trial;
  if (!trial || trial.status === 'not_started') {
    return {
      ok: false,
      httpStatus: 409,
      code: 'TRIAL_NOT_STARTED',
      message: `Start the free ${plugin.name} trial first — it includes ${plugin.trialAllowanceCredits} trial credits.`,
    };
  }
  if (trial.status === 'subscribed') {
    return {
      ok: false,
      httpStatus: 409,
      code: 'ALREADY_SUBSCRIBED',
      message: `You already have the full ${plugin.name} — build there any time.`,
      subscriptionUrl: plugin.appHref,
    };
  }
  if (trial.status === 'ended') {
    return {
      ok: false,
      httpStatus: 402,
      code: 'TRIAL_ENDED',
      message: `Your ${plugin.name} plugin trial has ended. Continue with the full ${plugin.name} subscription — your trial website is already in your Website Builder workspace.`,
      subscriptionUrl: plugin.productHref,
    };
  }
  if (trial.status !== 'active' || trial.remainingCredits < plugin.primaryAction.credits) {
    return {
      ok: false,
      httpStatus: 402,
      code: 'TRIAL_ALLOWANCE_EXHAUSTED',
      message: `Your ${plugin.name} trial credits are used up. Continue with the full ${plugin.name} subscription — your trial website is already in your Website Builder workspace.`,
      subscriptionUrl: plugin.productHref,
    };
  }
  return { ok: true, state };
}
