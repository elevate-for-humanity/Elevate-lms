'use client';

import { useEffect, useState } from 'react';

type HealthCheck = { name: string; passed: boolean; message: string };
type CapabilityHealth = {
  status: 'healthy' | 'degraded' | 'unavailable';
  checks: HealthCheck[];
};

/**
 * Media-library capability health: polls the built
 * /api/admin/media-assets/health route (Supabase Storage + media_assets
 * table), which nothing called before this strip.
 */
export function MediaAssetsHealthStrip() {
  const [health, setHealth] = useState<CapabilityHealth | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/admin/media-assets/health', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled) setHealth(data);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  if (!health) return null;
  return (
    <div className="border-b border-slate-200 bg-white px-4 py-2 text-sm">
      <span className="font-semibold text-slate-900">
        Media library: {health.status}
      </span>
      <span className="text-slate-600">
        {' — '}
        {health.checks.map((c) => `${c.name}: ${c.passed ? 'OK' : c.message}`).join(' · ')}
      </span>
    </div>
  );
}
