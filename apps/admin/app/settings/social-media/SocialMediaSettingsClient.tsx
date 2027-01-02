'use client';

import React, { useEffect, useState, useCallback } from 'react';
import {
  Globe, Share2, Video, MessageCircle,
  CheckCircle2, XCircle, Loader2, RefreshCw, Unlink,
  ExternalLink, AlertTriangle, Send,
} from 'lucide-react';

interface PlatformStatus {
  platform: string;
  connected: boolean;
  profile_data?: Record<string, unknown>;
  expires_at?: string;
  expired?: boolean;
  dry_run?: boolean;
  connection_status?: string;
  last_verified_at?: string;
  granted_scopes?: string[];
}

interface MetaConfigStatus {
  ready: boolean;
  service: string;
  callbackUrl: string;
  graphVersion: string;
  clientId: { configured: boolean; canonicalConfigured: boolean; runtimeMatchesCanonical: boolean };
  clientSecret: { configured: boolean; canonicalConfigured: boolean; runtimeMatchesCanonical: boolean };
  pageId: { configured: boolean; canonicalConfigured: boolean; runtimeMatchesCanonical: boolean };
}

interface GoogleConfigStatus {
  ready: boolean;
  service: string;
  callbackUrl: string;
  clientId: { configured: boolean; canonicalConfigured: boolean; runtimeMatchesCanonical: boolean };
  clientSecret: { configured: boolean; canonicalConfigured: boolean; runtimeMatchesCanonical: boolean };
}

const PLATFORMS = [
  {
    id: 'google_business',
    label: 'Google Business Profile',
    Icon: Globe,
    color: 'text-blue-700', bg: 'bg-blue-50', border: 'border-blue-200',
    authorizeUrl: '/api/auth/google-business/authorize',
    connectBg: 'bg-blue-700 hover:bg-blue-800',
    capabilities: ['Location discovery', 'Profile audit', 'Posts', 'Reviews'],
    available: true,
  },
  {
    id: 'facebook',
    label: 'Facebook',
    Icon: Globe,
    color: 'text-blue-600',
    bg: 'bg-blue-50',
    border: 'border-blue-200',
    authorizeUrl: 'https://www.elevateforhumanity.org/api/auth/facebook/authorize',
    connectBg: 'bg-blue-600 hover:bg-blue-700',
    capabilities: ['Posts', 'Photos', 'Videos', 'Reels', 'Stories'],
    available: true,
  },
  {
    id: 'instagram',
    label: 'Instagram',
    Icon: MessageCircle,
    color: 'text-pink-600',
    bg: 'bg-pink-50',
    border: 'border-pink-200',
    authorizeUrl: 'https://www.elevateforhumanity.org/api/auth/facebook/authorize',
    connectBg: 'bg-gradient-to-r from-purple-600 to-pink-600 hover:from-purple-700 hover:to-pink-700',
    capabilities: ['Posts', 'Reels', 'Stories', 'Carousels'],
    available: true,
  },
  {
    id: 'youtube',
    label: 'YouTube',
    Icon: Video,
    color: 'text-red-600',
    bg: 'bg-red-50',
    border: 'border-red-200',
    authorizeUrl: 'https://www.elevateforhumanity.org/api/auth/youtube/authorize',
    connectBg: 'bg-red-600 hover:bg-red-700',
    capabilities: ['Videos', 'Shorts', 'Community Posts'],
    available: false,
  },
  {
    id: 'linkedin',
    label: 'LinkedIn',
    Icon: Share2,
    color: 'text-blue-700',
    bg: 'bg-blue-50',
    border: 'border-blue-200',
    authorizeUrl: 'https://www.elevateforhumanity.org/api/auth/linkedin/authorize',
    connectBg: 'bg-blue-700 hover:bg-blue-800',
    capabilities: ['Posts', 'Articles', 'Videos'],
    available: false,
  },
];

export default function SocialMediaSettingsClient() {
  const [statuses, setStatuses] = useState<Record<string, PlatformStatus>>({});
  const [loading, setLoading] = useState(true);
  const [metaConfig, setMetaConfig] = useState<MetaConfigStatus | null>(null);
  const [googleConfig, setGoogleConfig] = useState<GoogleConfigStatus | null>(null);
  const [disconnecting, setDisconnecting] = useState<string | null>(null);
  const [toast, setToast] = useState<{ msg: string; type: 'success' | 'error' } | null>(null);

  const showToast = (msg: string, type: 'success' | 'error' = 'success') => {
    setToast({ msg, type });
    setTimeout(() => setToast(null), 4000);
  };

  const loadStatuses = useCallback(async () => {
    setLoading(true);
    try {
      const [statusResult, configResult, googleConfigResult] = await Promise.allSettled([
        fetch('/api/admin/social-media/status', { cache: 'no-store', signal: AbortSignal.timeout(12_000) }),
        fetch('/api/admin/social-media/config', { cache: 'no-store', signal: AbortSignal.timeout(12_000) }),
        fetch('/api/admin/social-media/google-config', { cache: 'no-store', signal: AbortSignal.timeout(12_000) }),
      ]);
      if (statusResult.status === 'fulfilled' && statusResult.value.ok) {
        const data = await statusResult.value.json();
        const map: Record<string, PlatformStatus> = {};
        for (const s of data.statuses ?? []) map[s.platform] = s;
        setStatuses(map);
      }
      if (configResult.status === 'fulfilled' && configResult.value.ok) {
        setMetaConfig(await configResult.value.json());
      }
      if (googleConfigResult.status === 'fulfilled' && googleConfigResult.value.ok) {
        setGoogleConfig(await googleConfigResult.value.json());
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadStatuses();
    const params = new URLSearchParams(window.location.search);
    const success = params.get('success');
    const error = params.get('error');
    if (success) {
      const platform = success.replace('_connected', '');
      showToast(`${platform.charAt(0).toUpperCase() + platform.slice(1)} connected successfully`);
      window.history.replaceState({}, '', window.location.pathname);
    }
    if (error) {
      showToast(`Connection failed: ${error.replace(/_/g, ' ')}`, 'error');
      window.history.replaceState({}, '', window.location.pathname);
    }
  }, [loadStatuses]);

  const disconnect = async (platform: string) => {
    setDisconnecting(platform);
    try {
      const res = await fetch('/api/admin/social-media/disconnect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ platform }),
      });
      if (res.ok) {
        showToast(`${platform} disconnected`);
        await loadStatuses();
      } else {
        showToast('Failed to disconnect', 'error');
      }
    } finally {
      setDisconnecting(null);
    }
  };

  const connectedCount = Object.values(statuses).filter(s => s.connected).length;

  return (
    <div className="max-w-3xl mx-auto px-4 py-8">
      {toast && (
        <div className={`fixed top-4 right-4 z-50 flex items-center gap-2 px-4 py-3 rounded-lg shadow-lg text-sm font-medium ${
          toast.type === 'success' ? 'bg-green-600 text-white' : 'bg-red-600 text-white'
        }`}>
          {toast.type === 'success' ? <CheckCircle2 className="w-4 h-4" /> : <XCircle className="w-4 h-4" />}
          {toast.msg}
        </div>
      )}

      <div className="mb-8">
        <h1 className="text-2xl font-bold text-gray-900">Social Media Accounts</h1>
        <p className="mt-1 text-sm text-gray-500">
          Connect your accounts to publish posts, reels, and blogs directly from the admin dashboard.
        </p>
        {!loading && (
          <div className="mt-3 flex items-center gap-2">
            <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium ${
              connectedCount > 0 ? 'bg-green-100 text-green-700' : 'bg-gray-100 text-gray-600'
            }`}>
              <span className={`w-1.5 h-1.5 rounded-full ${connectedCount > 0 ? 'bg-green-500' : 'bg-gray-400'}`} />
              {connectedCount} of {PLATFORMS.length} connected
            </span>
            <button onClick={loadStatuses} className="text-gray-400 hover:text-gray-600 transition-colors">
              <RefreshCw className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>

      {!loading && metaConfig && (
        <section className={`mb-6 rounded-xl border p-4 ${metaConfig.ready ? 'border-green-200 bg-green-50' : 'border-amber-300 bg-amber-50'}`}>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-slate-900">Meta production configuration</h2>
              <p className="mt-1 text-xs text-slate-600">Credentials are scoped to the Admin container. Secrets are never displayed here.</p>
            </div>
            <span className={`rounded-full px-3 py-1 text-xs font-bold ${metaConfig.ready ? 'bg-green-600 text-white' : 'bg-amber-600 text-white'}`}>
              {metaConfig.ready ? 'Ready for OAuth' : 'Configuration required'}
            </span>
          </div>
          <dl className="mt-4 grid gap-2 text-xs sm:grid-cols-3">
            {([
              ['App ID', metaConfig.clientId],
              ['App Secret', metaConfig.clientSecret],
              ['Page ID', metaConfig.pageId],
            ] as const).map(([label, value]) => (
              <div key={label} className="rounded-lg border border-black/5 bg-white/80 p-3">
                <dt className="font-semibold text-slate-600">{label}</dt>
                <dd className={`mt-1 font-bold ${value.configured ? 'text-green-700' : 'text-red-700'}`}>
                  {value.configured ? 'Loaded in Admin' : 'Missing from Admin'}
                </dd>
                {value.canonicalConfigured && !value.runtimeMatchesCanonical && (
                  <dd className="mt-1 text-amber-700">Saved value differs from this running container</dd>
                )}
              </div>
            ))}
          </dl>
          <p className="mt-3 break-all text-xs text-slate-600"><span className="font-semibold">Meta callback:</span> {metaConfig.callbackUrl}</p>
          {!metaConfig.ready && (
            <a href="/integrations/env-manager" className="mt-3 inline-flex rounded-lg bg-slate-900 px-3 py-2 text-xs font-bold text-white hover:bg-slate-800">
              Open Configuration Manager
            </a>
          )}
        </section>
      )}

      {!loading && googleConfig && (
        <section className={`mb-6 rounded-xl border p-4 ${googleConfig.ready ? 'border-green-200 bg-green-50' : 'border-amber-300 bg-amber-50'}`}>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-slate-900">Google Business production configuration</h2>
              <p className="mt-1 text-xs text-slate-600">Credentials are scoped to the Admin container. Secrets are never displayed here.</p>
            </div>
            <span className={`rounded-full px-3 py-1 text-xs font-bold ${googleConfig.ready ? 'bg-green-600 text-white' : 'bg-amber-600 text-white'}`}>
              {googleConfig.ready ? 'Ready for OAuth' : 'Configuration required'}
            </span>
          </div>
          <dl className="mt-4 grid gap-2 text-xs sm:grid-cols-2">
            {([
              ['Client ID', googleConfig.clientId],
              ['Client Secret', googleConfig.clientSecret],
            ] as const).map(([label, value]) => (
              <div key={label} className="rounded-lg border border-black/5 bg-white/80 p-3">
                <dt className="font-semibold text-slate-600">{label}</dt>
                <dd className={`mt-1 font-bold ${value.configured ? 'text-green-700' : 'text-red-700'}`}>
                  {value.configured ? 'Loaded in Admin' : 'Missing from Admin'}
                </dd>
                {value.canonicalConfigured && !value.runtimeMatchesCanonical && (
                  <dd className="mt-1 text-amber-700">Saved value differs from this running container</dd>
                )}
              </div>
            ))}
          </dl>
          <p className="mt-3 break-all text-xs text-slate-600"><span className="font-semibold">Google Business callback:</span> {googleConfig.callbackUrl}</p>
          {!googleConfig.ready && (
            <a href="/integrations/env-manager" className="mt-3 inline-flex rounded-lg bg-slate-900 px-3 py-2 text-xs font-bold text-white hover:bg-slate-800">
              Open Configuration Manager
            </a>
          )}
        </section>
      )}

      <div className="space-y-3">
        {PLATFORMS.map(({ id, label, Icon, color, bg, border, authorizeUrl, connectBg, capabilities, available }) => {
          const status = statuses[id];
          const connected = status?.connected ?? false;
          const expired = status?.expired ?? false;
          const configReady = id === 'google_business'
            ? googleConfig?.ready ?? false
            : (id === 'facebook' || id === 'instagram')
              ? metaConfig?.ready ?? false
              : true;
          const profileName =
            (status?.profile_data as any)?.title ||
            (status?.profile_data as any)?.name ||
            (status?.profile_data as any)?.username ||
            (status?.profile_data as any)?.data?.name ||
            null;
          const authorizedBy = status?.profile_data?.authorized_by as { id?: string; name?: string } | undefined;
          const publishesTo = status?.profile_data?.publishes_to as { id?: string; name?: string; username?: string } | undefined;

          return (
            <div key={id} className={`grid gap-4 rounded-xl border bg-white p-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center ${connected ? border : 'border-gray-200'}`}>
              <div className="flex min-w-0 items-center gap-4">
                <div className={`w-10 h-10 rounded-lg ${connected ? bg : 'bg-gray-100'} flex items-center justify-center`}>
                  <Icon className={`w-5 h-5 ${connected ? color : 'text-gray-400'}`} />
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-gray-900 text-sm">{label}</span>
                    {connected && !expired && (
                      <span className="flex items-center gap-1 text-xs text-green-600 font-medium">
                        <CheckCircle2 className="w-3 h-3" /> Connected
                      </span>
                    )}
                    {connected && status?.dry_run !== false && (
                      <span className="flex items-center gap-1 text-xs font-medium text-amber-700">
                        <AlertTriangle className="h-3 w-3" /> Read-only; external writes blocked
                      </span>
                    )}
                    {connected && expired && (
                      <span className="flex items-center gap-1 text-xs text-amber-600 font-medium">
                        <AlertTriangle className="w-3 h-3" /> Token expired
                      </span>
                    )}
                  </div>
                  {connected && profileName && (
                    <p className="mt-0.5 truncate text-xs text-gray-500">{profileName}</p>
                  )}
                  {status?.last_verified_at && (
                    <p className="mt-0.5 text-xs text-gray-500">Verified {new Date(status.last_verified_at).toLocaleString()}</p>
                  )}
                  {(id === 'facebook' || id === 'instagram') && (
                    <dl className="mt-3 grid gap-2 text-xs sm:grid-cols-2">
                      <div className="rounded-lg bg-slate-50 p-2.5">
                        <dt className="font-semibold text-slate-500">Authorized by</dt>
                        <dd className="mt-1 font-bold text-slate-800">{authorizedBy?.name ?? (connected ? 'Reconnect to record identity' : 'Not connected')}</dd>
                        {authorizedBy?.id && <dd className="mt-0.5 text-slate-500">Profile ID {authorizedBy.id}</dd>}
                      </div>
                      <div className="rounded-lg bg-slate-50 p-2.5">
                        <dt className="font-semibold text-slate-500">Publishes to</dt>
                        <dd className="mt-1 font-bold text-slate-800">{publishesTo?.name ?? publishesTo?.username ?? profileName ?? 'Not connected'}</dd>
                        {(publishesTo?.id ?? status?.profile_data?.id) && <dd className="mt-0.5 text-slate-500">Destination ID {publishesTo?.id ?? String(status?.profile_data?.id)}</dd>}
                      </div>
                    </dl>
                  )}
                  {!connected && (
                    <p className="mt-0.5 text-xs leading-relaxed text-gray-500">{capabilities.join(' · ')}</p>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 sm:justify-end">
                {loading ? (
                  <Loader2 className="w-4 h-4 animate-spin text-gray-400" />
                ) : connected && !expired ? (
                  <>
                    {status?.dry_run === false ? <a
                      href={`/social-media/campaigns/new?platform=${id}`}
                      className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-gray-700 bg-gray-100 hover:bg-gray-200 rounded-lg transition-colors"
                    >
                      <Send className="w-3 h-3" /> Post
                    </a> : null}
                    <button
                      onClick={() => disconnect(id)}
                      disabled={disconnecting === id}
                      className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-red-600 bg-red-50 hover:bg-red-100 rounded-lg transition-colors disabled:opacity-50"
                    >
                      {disconnecting === id ? <Loader2 className="w-3 h-3 animate-spin" /> : <Unlink className="w-3 h-3" />}
                      Disconnect
                    </button>
                  </>
                ) : available && configReady ? (
                  <a
                    href={authorizeUrl}
                    className={`flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold text-white rounded-lg transition-colors ${connectBg}`}
                  >
                    <ExternalLink className="w-3 h-3" />
                    {id === 'instagram' ? 'Connect with Meta' : 'Connect'}
                  </a>
                ) : available ? (
                  <span className="rounded-lg bg-amber-100 px-3 py-2 text-xs font-semibold text-amber-800">
                    Configure Admin first
                  </span>
                ) : (
                  <span className="rounded-lg bg-slate-100 px-3 py-2 text-xs font-semibold text-slate-600">
                    OAuth setup required
                  </span>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
