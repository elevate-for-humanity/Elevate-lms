import { NextRequest, NextResponse } from 'next/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { apiRequireAdmin } from '@/lib/admin/guards';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { getInvictaPlans, INVICTA_APP_SLUG } from '@/lib/invicta/plans';
import { isInvictaTestAccount } from '@/lib/invicta/test-accounts';
import { logger } from '@/lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET /api/admin/invicta/access-counter
 *
 * Owner counter for Invicta: how many people have access to the app.
 * Elizabeth's rule: real customers are the headline; test/QA accounts are
 * counted separately and labeled — never blended in (see
 * lib/invicta/test-accounts.ts for the classification).
 *
 * Sources (all read live on every request — no caching):
 * - Access: public.user_app_subscriptions (app_slug = 'invicta'); a person
 *   has access while their subscription is not canceled. A person with
 *   several subscription rows is counted once.
 * - Identity + profile last sign-in: public.profiles.
 * - Auth last sign-in: auth.users via the service-role admin API
 *   (profiles.last_sign_in_at is not maintained for app customers, so the
 *   auth record is the truthful source; profile value is the fallback).
 * - Last chat: public.invicta_chat_messages (max created_at per user).
 * - Last job: public.studio_runs and public.invicta_general_jobs
 *   (max created_at per user across both).
 *
 * "Sign-ups today" is the America/New_York calendar day; "last 7 days" is
 * the rolling 168 hours before now. Both count subscription created_at.
 */

const PEOPLE_LIMIT = 500;
const ACTIVITY_LIMIT = 1000;

type Person = {
  user_id: string;
  name: string | null;
  email: string | null;
  plan: string | null;
  plan_label: string;
  status: string | null;
  signed_up_at: string | null;
  last_sign_in_at: string | null;
  last_chat_at: string | null;
  last_job_at: string | null;
};

type Bucket = {
  total: number;
  trial: number;
  paid: number;
  by_tier: Array<{ plan: string; label: string; count: number }>;
  signups_today: number;
  signups_last_7_days: number;
  people: Person[];
};

/** Start of the current America/New_York calendar day, as a UTC instant. */
function startOfTodayEastern(now: Date): Date {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? '0');
  const year = get('year');
  const month = get('month');
  const day = get('day');
  // Guess EST (UTC-5), then correct once using the actual offset at the
  // guessed instant — converges for both EST and EDT midnights.
  let utcMs = Date.UTC(year, month - 1, day, 5, 0, 0);
  const localAtGuess = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(new Date(utcMs));
  const lg = (type: string) => Number(localAtGuess.find((p) => p.type === type)?.value ?? '0');
  const guessLocalAsUtc = Date.UTC(
    lg('year'),
    lg('month') - 1,
    lg('day'),
    lg('hour'),
    lg('minute'),
    lg('second'),
  );
  utcMs += Date.UTC(year, month - 1, day, 0, 0, 0) - guessLocalAsUtc;
  return new Date(utcMs);
}

function maxIso(values: Array<string | null | undefined>): string | null {
  let best: string | null = null;
  for (const value of values) {
    if (value && (!best || value > best)) best = value;
  }
  return best;
}

export async function GET(request: NextRequest) {
  const rateLimited = await applyRateLimit(request, 'api');
  if (rateLimited) return rateLimited;

  const auth = await apiRequireAdmin(request);
  if (auth.error) return auth.error;

  try {
    const db = await requireAdminClient();
    const now = new Date();
    const todayStart = startOfTodayEastern(now);
    const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);

    const [plans, subscriptionsResult] = await Promise.all([
      getInvictaPlans(db),
      db
        .from('user_app_subscriptions')
        .select('id, user_id, plan, status, created_at, updated_at')
        .eq('app_slug', INVICTA_APP_SLUG)
        .order('created_at', { ascending: true })
        .limit(PEOPLE_LIMIT),
    ]);
    if (subscriptionsResult.error) throw subscriptionsResult.error;

    const planLabel = (slug: string | null) =>
      plans.find((plan) => plan.slug === slug)?.name ?? slug ?? '—';

    // One person per user_id; the earliest subscription row is the sign-up,
    // the latest row carries the current plan/status.
    type SubRow = {
      id: string;
      user_id: string | null;
      plan: string | null;
      status: string | null;
      created_at: string | null;
      updated_at: string | null;
    };
    const byUser = new Map<string, { first: SubRow; latest: SubRow }>();
    for (const row of (subscriptionsResult.data ?? []) as SubRow[]) {
      if (!row.user_id) continue;
      const key = String(row.user_id);
      const existing = byUser.get(key);
      if (!existing) {
        byUser.set(key, { first: row, latest: row });
      } else {
        if ((row.created_at ?? '') < (existing.first.created_at ?? '')) existing.first = row;
        if ((row.updated_at ?? '') >= (existing.latest.updated_at ?? '')) existing.latest = row;
      }
    }
    const userIds = Array.from(byUser.keys());

    // Identity from profiles.
    const profileById = new Map<string, { full_name: string | null; email: string | null; last_sign_in_at: string | null }>();
    if (userIds.length) {
      const { data: profiles, error: profilesError } = await db
        .from('profiles')
        .select('id, full_name, email, last_sign_in_at')
        .in('id', userIds);
      if (profilesError) throw profilesError;
      for (const profile of profiles ?? []) {
        profileById.set(String(profile.id), {
          full_name: profile.full_name ?? null,
          email: profile.email ?? null,
          last_sign_in_at: profile.last_sign_in_at ?? null,
        });
      }
    }

    // Auth last sign-in (profiles.last_sign_in_at is null for app
    // customers; the auth record is maintained). Best-effort per user.
    const authSignInById = new Map<string, string | null>();
    await Promise.all(
      userIds.map(async (userId) => {
        try {
          const { data } = await db.auth.admin.getUserById(userId);
          authSignInById.set(userId, data?.user?.last_sign_in_at ?? null);
        } catch {
          authSignInById.set(userId, null);
        }
      }),
    );

    // Last chat per user.
    const lastChatById = new Map<string, string>();
    if (userIds.length) {
      const { data: chats, error: chatsError } = await db
        .from('invicta_chat_messages')
        .select('user_id, created_at')
        .in('user_id', userIds)
        .order('created_at', { ascending: false })
        .limit(ACTIVITY_LIMIT);
      if (chatsError) throw chatsError;
      for (const chat of chats ?? []) {
        const key = String(chat.user_id);
        if (!lastChatById.has(key) && chat.created_at) lastChatById.set(key, chat.created_at);
      }
    }

    // Last job per user across the studio run log and Invicta's own jobs.
    const lastJobById = new Map<string, string>();
    if (userIds.length) {
      const [runsResult, jobsResult] = await Promise.all([
        db
          .from('studio_runs')
          .select('user_id, created_at')
          .in('user_id', userIds)
          .order('created_at', { ascending: false })
          .limit(ACTIVITY_LIMIT),
        db
          .from('invicta_general_jobs')
          .select('owner_id, created_at')
          .in('owner_id', userIds)
          .order('created_at', { ascending: false })
          .limit(ACTIVITY_LIMIT),
      ]);
      if (runsResult.error) throw runsResult.error;
      if (jobsResult.error) throw jobsResult.error;
      for (const run of runsResult.data ?? []) {
        const key = String(run.user_id);
        const current = lastJobById.get(key);
        if (run.created_at && (!current || run.created_at > current)) lastJobById.set(key, run.created_at);
      }
      for (const job of jobsResult.data ?? []) {
        const key = String(job.owner_id);
        const current = lastJobById.get(key);
        if (job.created_at && (!current || job.created_at > current)) lastJobById.set(key, job.created_at);
      }
    }

    const isCanceled = (status: string | null) => status === 'canceled' || status === 'cancelled';

    const people: Person[] = userIds.map((userId) => {
      const { first, latest } = byUser.get(userId)!;
      const profile = profileById.get(userId);
      return {
        user_id: userId,
        name: profile?.full_name ?? null,
        email: profile?.email ?? null,
        plan: latest.plan,
        plan_label: planLabel(latest.plan),
        status: latest.status,
        signed_up_at: first.created_at,
        last_sign_in_at: authSignInById.get(userId) ?? profile?.last_sign_in_at ?? null,
        last_chat_at: lastChatById.get(userId) ?? null,
        last_job_at: lastJobById.get(userId) ?? null,
      };
    });

    const bucketize = (members: Person[]): Bucket => {
      const withAccess = members.filter((person) => !isCanceled(person.status));
      const tierCounts = new Map<string, number>();
      for (const person of withAccess) {
        const key = person.plan ?? 'unknown';
        tierCounts.set(key, (tierCounts.get(key) ?? 0) + 1);
      }
      return {
        total: withAccess.length,
        trial: withAccess.filter((p) => p.status === 'trial' || p.status === 'trial_held').length,
        paid: withAccess.filter((p) => p.status === 'active').length,
        by_tier: Array.from(tierCounts.entries())
          .map(([plan, count]) => ({ plan, label: planLabel(plan === 'unknown' ? null : plan), count }))
          .sort((a, b) => b.count - a.count),
        signups_today: members.filter(
          (p) => p.signed_up_at && new Date(p.signed_up_at) >= todayStart,
        ).length,
        signups_last_7_days: members.filter(
          (p) => p.signed_up_at && new Date(p.signed_up_at) >= sevenDaysAgo,
        ).length,
        people: [...members].sort((a, b) => (b.signed_up_at ?? '').localeCompare(a.signed_up_at ?? '')),
      };
    };

    const realPeople = people.filter((person) => !isInvictaTestAccount(person.email));
    const testPeople = people.filter((person) => isInvictaTestAccount(person.email));

    return NextResponse.json({
      as_of: now.toISOString(),
      real: bucketize(realPeople),
      test: bucketize(testPeople),
    });
  } catch (error) {
    logger.error('[admin/invicta/access-counter] Counter read failed', error);
    return NextResponse.json({ error: 'Invicta access counter could not be loaded.' }, { status: 500 });
  }
}
