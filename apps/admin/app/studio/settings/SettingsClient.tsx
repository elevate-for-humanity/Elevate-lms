'use client';

import { useEffect, useState } from 'react';
import Image from 'next/image';
import { Settings, RefreshCw, CheckCircle, XCircle, AlertCircle } from 'lucide-react';
import { GOOGLE_CLOUD_SERVICES } from '@/lib/platform/hosting';
import { repositoryAccess } from '@/lib/devstudio/github-access-status';
import { isSupabaseAuthConfigured } from '@/lib/supabase/public-config';

type ProbeStatus = 'completed' | 'timed_out' | 'unavailable';
const providers = {
  hasXAI: 'Grok / xAI', hasGroq: 'Groq', hasGemini: 'Gemini',
  hasOpenAI: 'OpenAI', hasAnthropic: 'Anthropic',
} as const;

interface HealthStatus extends Partial<Record<keyof typeof providers, boolean | null>> {
  hasGitHub?: boolean | null;
  githubTokenValid?: boolean | null;
  githubAuthError?: string | null;
  probes?: Partial<Record<'credentials' | 'ai' | 'github', { status?: ProbeStatus }>>;
  execution?: { ready?: boolean; status?: string };
}
interface HealthCheck {
  name: string;
  status: 'healthy' | 'degraded' | 'offline' | 'configured' | 'unconfigured' | 'unverified';
  detail: string;
}

function runtimeSettings(health: HealthStatus): HealthCheck[] {
  const check = health.probes?.credentials?.status ?? health.probes?.ai?.status;
  const results = (Object.keys(providers) as Array<keyof typeof providers>).map((key): HealthCheck => {
    const name = providers[key];
    if (health[key] === true) return { name, status: 'configured', detail: 'The runtime reported a credential. Provider connectivity is checked separately.' };
    if (health[key] === false && check === 'completed') return { name, status: 'unconfigured', detail: 'The runtime found no usable credential for this provider.' };
    return { name, status: 'unverified', detail: check === 'timed_out' ? 'The credential check timed out.' : 'Credential configuration could not be verified.' };
  });
  const github = health.probes?.github?.status;
  const name = 'GitHub repository';
  const access = repositoryAccess(health);
  if (access === true) {
    results.push({ name, status: 'healthy', detail: 'The credential could read the main branch of Elevate-lms.' });
  } else if (access === false && (health.hasGitHub === true || health.githubAuthError)) {
    results.push({ name, status: 'degraded', detail: 'The configured credentials cannot access the repository.' });
  } else if (health.hasGitHub === true) {
    results.push({ name, status: 'unverified', detail: 'A GitHub credential was found. Repository read access has not been verified.' });
  } else if (health.hasGitHub === false && github === 'completed' && !health.githubAuthError) {
    results.push({ name, status: 'unconfigured', detail: 'No GitHub credential was resolved.' });
  } else {
    results.push({ name, status: 'unverified', detail: github === 'timed_out' ? 'The GitHub check timed out.' : 'GitHub authentication could not be verified.' });
  }
  const ready = health.execution?.ready;
  results.push({
    name: 'Admin-native execution',
    status: ready === true ? 'configured' : health.execution?.status === 'missing-prerequisites' ? 'degraded' : 'unverified',
    detail: ready === true ? 'Execution prerequisites passed. Task and deployment runs provide end-to-end evidence.'
      : health.execution?.status === 'missing-prerequisites' ? 'One or more execution prerequisites are unavailable.'
      : 'The execution prerequisites could not all be verified.',
  });
  return results;
}

export default function SettingsClient() {
  const [checks, setChecks] = useState<HealthCheck[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  async function fetchHealth() {
    setLoading(true);
    setError(null);
    const results: HealthCheck[] = [];

    // Client-side NEXT_PUBLIC_ check (inlined at build time)
    const supabaseConfigured = isSupabaseAuthConfigured();
    results.push({
      name: 'Supabase',
      status: supabaseConfigured ? 'degraded' : 'offline',
      detail: supabaseConfigured
        ? 'Configured; live database health is verified by the Admin health endpoint'
        : 'Supabase unavailable',
    });

    // Canonical Admin-owned Dev Studio health endpoint — granular provider + shell checks
    try {
      const res = await fetch('/api/admin/dev-studio/health', { cache: 'no-store', signal: AbortSignal.timeout(15_000) });
      if (!res.ok) throw new Error(`Studio health returned HTTP ${res.status}.`);
      const health: HealthStatus = await res.json();
      results.push(...runtimeSettings(health));
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Failed to reach /api/admin/dev-studio/health');
      results.push(...runtimeSettings({}));
      results.push({
        name: 'Dev Studio API',
        status: 'offline',
        detail: 'Health endpoint not responding',
      });
    }

    // Use the same canonical service probe shown by Containers and System Health.
    try {
      const res = await fetch('/api/admin/dev-studio/services', { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const services = Array.isArray(data.services) ? data.services : [];
      const probed = services.length > 0;
      const allHealthy =
        probed && services.every((service: { healthy?: boolean }) => service.healthy === true);
      results.push({
        name: 'Google Cloud Run',
        status: allHealthy ? 'healthy' : probed ? 'degraded' : 'offline',
        detail: allHealthy
          ? `${services.length} service health probes passed`
          : probed
            ? 'Configured, but one or more service probes are not healthy'
            : 'No services returned by the canonical service endpoint',
      });
    } catch (serviceError) {
      results.push({
        name: 'Google Cloud Run',
        status: 'offline',
        detail:
          serviceError instanceof Error ? serviceError.message : 'Unable to reach service API',
      });
    }

    // GitHub App branch-policy check for Elevate-lms main (never exposes
    // credential material — the route returns policy facts only).
    try {
      const res = await fetch('/api/admin/dev-studio/github-policy', { cache: 'no-store', signal: AbortSignal.timeout(15_000) });
      const data = await res.json().catch(() => ({}));
      const policy = (data as { policy?: { requiredChecks?: unknown[]; pullRequestRequired?: boolean; requiredApprovals?: number | null; enforceAdmins?: boolean } }).policy;
      if ((data as { ok?: boolean }).ok && policy) {
        const checkCount = policy.requiredChecks?.length ?? 0;
        results.push({
          name: 'GitHub branch policy',
          status: 'healthy',
          detail: `Elevate-lms main: ${checkCount} required check(s)${policy.pullRequestRequired ? `, PR review required (${policy.requiredApprovals ?? 0} approval(s))` : ', no PR review requirement'}${policy.enforceAdmins ? ', enforced for admins' : ''}.`,
        });
      } else {
        results.push({
          name: 'GitHub branch policy',
          status: 'degraded',
          detail: `Policy check unavailable (${(data as { reason?: string }).reason ?? `HTTP ${res.status}`}).`,
        });
      }
    } catch (policyError) {
      results.push({
        name: 'GitHub branch policy',
        status: 'offline',
        detail: policyError instanceof Error ? policyError.message : 'Unable to reach branch-policy API',
      });
    }

    setChecks(results);
    setLoading(false);
  }

  useEffect(() => {
    fetchHealth();
  }, []);

  return (
    <div className="min-h-screen bg-white">
      <div className="relative h-[280px] w-full overflow-hidden">
        <Image
          src="/images/pages/admin-activity-hero.webp"
          alt="System Settings"
          fill
          className="object-cover"
          priority
          sizes="100vw"
        />
        <div className="absolute inset-0 bg-gradient-to-r from-slate-900/80 to-gray-900/60" />
        <div className="absolute inset-0 flex items-center">
          <div className="max-w-5xl mx-auto px-6 w-full">
            <div className="flex items-center gap-3 mb-3">
              <Settings className="h-8 w-8 text-white/90" />
              <span className="text-xs font-semibold tracking-widest uppercase bg-white/20 backdrop-blur-sm px-3 py-1 rounded-full text-white">
                Infrastructure
              </span>
            </div>
            <h1 className="text-3xl sm:text-4xl font-extrabold text-white leading-tight">
              System Settings
            </h1>
            <p className="text-slate-200 text-lg mt-2 max-w-2xl">
              Health monitoring, configuration status, and infrastructure overview.
            </p>
          </div>
        </div>
      </div>

      <div className="max-w-5xl mx-auto px-6 py-10">
        <div className="flex items-center justify-end mb-8">
          <button
            onClick={fetchHealth}
            disabled={loading}
            className="inline-flex items-center gap-2 rounded-full border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 transition shadow-sm"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} /> Refresh
          </button>
        </div>

        {error && (
          <div className="rounded-xl border border-red-200 bg-red-50 px-5 py-4 text-sm text-red-700 mb-6 flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" />
            {error}
          </div>
        )}

        <div className="rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden mb-8">
          <div className="bg-gradient-to-r from-slate-50 to-white px-6 py-4 border-b border-slate-100">
            <h2 className="text-sm font-bold text-slate-900">Service Health</h2>
          </div>
          <div className="divide-y divide-slate-100">
            {checks.map((check) => {
              const Icon = check.status === 'healthy' || check.status === 'configured' ? CheckCircle : check.status === 'offline' ? XCircle : AlertCircle;
              const color =
                check.status === 'healthy'
                  ? 'text-emerald-500'
                  : check.status === 'degraded'
                    ? 'text-amber-500'
                    : check.status === 'offline' ? 'text-red-500' : 'text-slate-500';
              return (
                <div
                  key={check.name}
                  className="flex items-center justify-between px-6 py-4 hover:bg-slate-50 transition"
                >
                  <div className="flex items-center gap-3">
                    <Icon className={`h-5 w-5 ${color}`} />
                    <div>
                      <p className="text-sm font-medium text-slate-900">{check.name}</p>
                      <p className="text-xs text-slate-500">{check.detail}</p>
                    </div>
                  </div>
                  <span
                    className={`rounded-full px-3 py-1 text-[11px] font-bold capitalize ${
                      check.status === 'healthy'
                        ? 'bg-emerald-50 text-emerald-700'
                        : check.status === 'degraded'
                          ? 'bg-amber-50 text-amber-700'
                          : check.status === 'offline' ? 'bg-red-50 text-red-700' : 'bg-slate-100 text-slate-700'
                    }`}
                  >
                    {check.status}
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-gradient-to-br from-blue-50 to-white p-6 shadow-sm">
          <h2 className="text-sm font-bold text-slate-900 mb-4">Deployment Configuration</h2>
          <div className="grid sm:grid-cols-2 gap-4">
            <div className="rounded-xl bg-white border border-slate-200 p-4">
              <p className="text-xs text-slate-500 mb-1">Admin Service</p>
              <p className="font-mono text-sm font-bold text-blue-700">
                {GOOGLE_CLOUD_SERVICES.admin}
              </p>
              <p className="text-xs text-slate-400 mt-1">admin.elevateforhumanity.org</p>
            </div>
            <div className="rounded-xl bg-white border border-slate-200 p-4">
              <p className="text-xs text-slate-500 mb-1">LMS Service</p>
              <p className="font-mono text-sm font-bold text-emerald-700">
                {GOOGLE_CLOUD_SERVICES.lms}
              </p>
              <p className="text-xs text-slate-400 mt-1">app.elevateforhumanity.org</p>
            </div>
            <div className="rounded-xl bg-white border border-slate-200 p-4">
              <p className="text-xs text-slate-500 mb-1">Database</p>
              <p className="font-mono text-sm font-bold text-slate-700">cuxzzpsyufcewtmicszk</p>
              <p className="text-xs text-slate-400 mt-1">Supabase PostgreSQL</p>
            </div>
            <div className="rounded-xl bg-white border border-slate-200 p-4">
              <p className="text-xs text-slate-500 mb-1">Platform</p>
              <p className="font-mono text-sm font-bold text-slate-700">Google Cloud Run</p>
              <p className="text-xs text-slate-400 mt-1">Docker + CI/CD</p>
            </div>
          </div>
        </div>
      </div>
      {checks.length === 0 && !loading && !error && (
        <p className="py-8 text-center text-sm text-slate-500">
          Health check unavailable — verify /api/admin/dev-studio/health endpoint is deployed
        </p>
      )}
    </div>
  );
}
