import { Metadata } from 'next';
import { createClient } from '@/lib/supabase/server';
import { redirect } from 'next/navigation';
import { SamGovApp } from './SamGovApp';
import { Breadcrumbs } from '@/components/ui/Breadcrumbs';
import { syncPaidAppSubscription } from '@/lib/apps/sync-paid-app-subscription';
import { getVerifiedUser } from '@/lib/auth/resolve-session';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'SAM.gov Assistant | Elevate Apps',
  description: 'Federal contractor registration and compliance management.',
};

type SamSetupContext = {
  entity?: string;
  status?: string;
  goal?: string;
  team?: string;
};

function cleanSetupValue(value: string | string[] | undefined, max = 500): string | undefined {
  const raw = Array.isArray(value) ? value[0] : value;
  if (!raw) return undefined;
  const cleaned = Array.from(raw.trim())
    .filter((character) => {
      const code = character.charCodeAt(0);
      return code > 31 && code !== 127;
    })
    .join('')
    .slice(0, max);
  return cleaned || undefined;
}

export default async function SamGovPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const setupContext: SamSetupContext | null =
    params.setup === 'guided'
      ? {
          entity: cleanSetupValue(params.entity),
          status: cleanSetupValue(params.status, 100),
          goal: cleanSetupValue(params.goal),
          team: cleanSetupValue(params.team, 100),
        }
      : null;

  const supabase = await createClient();
  const verifiedSession = await getVerifiedUser(supabase);
  const user = verifiedSession.user;
  if (!user) {
    const redirectTarget = new URLSearchParams();
    redirectTarget.set(
      'redirect',
      `/apps/sam-gov?${new URLSearchParams(
        Object.entries(params).flatMap(([key, value]) => {
          const first = Array.isArray(value) ? value[0] : value;
          return first ? [[key, first] as [string, string]] : [];
        }),
      ).toString()}`,
    );
    redirectTarget.set('message', 'login-required');
    redirect(`/login?${redirectTarget.toString()}`);
  }

  const { data: storedSubscription } = await supabase
    .from('user_app_subscriptions')
    .select('*')
    .eq('user_id', user.id)
    .eq('app_slug', 'sam-gov')
    .maybeSingle();

  if (!storedSubscription) {
    const trial = new URL('/apps/sam-gov/start-trial', 'https://www.elevateforhumanity.org');
    Object.entries(params).forEach(([key, value]) => {
      const first = Array.isArray(value) ? value[0] : value;
      if (first) trial.searchParams.set(key, first);
    });
    redirect(`${trial.pathname}${trial.search}`);
  }
  const subscription = await syncPaidAppSubscription(storedSubscription);

  if (subscription.status !== 'trial' && subscription.status !== 'active') {
    redirect(
      subscription.upgrade_url ||
        `/store/apps/sam-gov?reason=${encodeURIComponent(subscription.access_reason || subscription.status || 'subscription-required')}`,
    );
  }

  let trialDaysRemaining = 0;
  if (subscription.status === 'trial' && subscription.trial_ends_at) {
    trialDaysRemaining = Math.max(
      0,
      Math.ceil((new Date(subscription.trial_ends_at).getTime() - Date.now()) / 86400000),
    );
  }

  const { data: entities, error: entitiesError } = await supabase
    .from('sam_entities')
    .select('*')
    .eq('user_id', user.id)
    .order('updated_at', { ascending: false });
  if (entitiesError) throw new Error('Unable to load SAM.gov entity records');

  const entityIds = entities?.map((e) => e.id) || [];
  let documents: any[] = [];
  let alerts: any[] = [];
  if (entityIds.length > 0) {
    const [docsResult, alertsResult] = await Promise.all([
      supabase
        .from('sam_documents')
        .select('*')
        .in('entity_id', entityIds)
        .eq('user_id', user.id)
        .order('uploaded_at', { ascending: false }),
      supabase
        .from('sam_alerts')
        .select('*')
        .in('entity_id', entityIds)
        .eq('user_id', user.id)
        .eq('status', 'active')
        .eq('is_read', false)
        .lte('due_date', new Date(Date.now() + 90 * 86400000).toISOString().slice(0, 10))
        .order('created_at', { ascending: false })
        .limit(20),
    ]);
    if (docsResult.error || alertsResult.error)
      throw new Error('Unable to load SAM.gov documents or reminders');
    documents = docsResult.data || [];
    alerts = alertsResult.data || [];
  }

  return (
    <div className="min-h-screen bg-white">
      <div className="bg-white border-b">
        <div className="max-w-6xl mx-auto px-4 py-3">
          <Breadcrumbs items={[{ label: 'Apps', href: '/platform' }, { label: 'SAM.gov' }]} />
        </div>
      </div>
      <SamGovApp
        user={user}
        subscription={subscription}
        entities={entities || []}
        documents={documents}
        alerts={alerts}
        trialDaysRemaining={trialDaysRemaining}
        setupContext={setupContext}
      />
    </div>
  );
}
