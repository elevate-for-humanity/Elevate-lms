import 'server-only';

import { hydrateProcessEnv } from '@/lib/secrets';
import { matchSceneCandidates } from './matcher';
import type { AcquiredAsset, MediaCandidate, SceneMediaIntake } from './types';

/**
 * Envato channel — driven by the login the platform already holds.
 *
 * The held login is NOT a username/password and NOT the Envato Market API
 * token (that token belongs to a different product; the acquisition command
 * forbids the Market/API route for Elements). The login lives in the Studio
 * browser service's ProviderSessionStore: the account's Envato storage
 * state (cookies + origins, envato.com domains only), AES-256-GCM
 * encrypted on the service's disk, scoped `envato:<ownerId>`, and restored
 * into every new browser session for that owner.
 *
 * Verified live Dec 24, 2026 against the deployed service
 * (elevate-studio-browser): a session created for the media runs' owner
 * reported restored=true, and the restored browser held
 * https://app.envato.com/workspaces and /downloads without a sign-in
 * redirect, with an account control present and no sign-in call-to-action.
 * The login authenticates today. Verification is nevertheless repeated at
 * the start of every run (verifyEnvatoHeldSession): if the session ever
 * stops authenticating, scenes park with ENVATO_SESSION_NOT_AUTHENTICATED
 * instead of failing silently.
 *
 * Acquisition through this channel follows the workspace flow's own
 * mechanics: navigate the authenticated app, inspect the actual item page,
 * and only acquire when the item page itself shows its license detail and a
 * working download control. The observed evidence (item ID, item URL,
 * license banner line, observation time) is recorded exactly in the shape
 * the platform-media adapter already accepts for workspace acquisitions.
 */

export type BrowserControl = {
  ref: string;
  name?: string;
  href?: string;
  role?: string;
  disabled?: boolean;
  placeholder?: string;
};

export type BrowserSnapshot = {
  url?: string;
  title?: string;
  visibleText?: string;
  controls?: BrowserControl[];
  headings?: Array<{ level?: number; text?: string }>;
};

export type BrowserSession = { id: string; token: string; restored: boolean; url: string };

type FetchImpl = typeof fetch;

export class EnvatoSessionError extends Error {
  readonly code: string;
  readonly retryable: boolean;
  constructor(code: string, retryable = false) {
    super(code);
    this.name = 'EnvatoSessionError';
    this.code = code;
    this.retryable = retryable;
  }
}

export class StudioBrowserClient {
  private readonly fetchImpl: FetchImpl;
  private baseUrl: string | null;
  private secret: string | null;

  constructor(options: { baseUrl?: string; secret?: string; fetchImpl?: FetchImpl } = {}) {
    this.baseUrl = options.baseUrl?.replace(/\/$/, '') ?? null;
    this.secret = options.secret ?? null;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  async configured(): Promise<boolean> {
    const config = await this.config();
    return Boolean(config);
  }

  private async config(): Promise<{ baseUrl: string; secret: string } | null> {
    if (this.baseUrl && this.secret) return { baseUrl: this.baseUrl, secret: this.secret };
    await hydrateProcessEnv();
    const baseUrl = (process.env.STUDIO_BROWSER_URL || '').replace(/\/$/, '');
    const secret = process.env.STUDIO_BROWSER_SECRET || '';
    if (!baseUrl || !secret) return null;
    this.baseUrl = baseUrl;
    this.secret = secret;
    return { baseUrl, secret };
  }

  private async readJson<T>(response: Response, fallback: string): Promise<T> {
    const payload = await response.json().catch(() => null);
    if (!response.ok) {
      const reason =
        payload && typeof payload === 'object' && 'error' in payload
          ? String((payload as { error?: unknown }).error)
          : fallback;
      throw new EnvatoSessionError(`ENVATO_SERVICE_${response.status}_${reason}`.slice(0, 120), response.status >= 500);
    }
    return payload as T;
  }

  async createSession(ownerId: string, target: string): Promise<BrowserSession> {
    const config = await this.config();
    if (!config) throw new EnvatoSessionError('ENVATO_BROWSER_SERVICE_NOT_CONFIGURED');
    const payload = await this.readJson<{ id: string; token: string; restored?: boolean; url: string }>(
      await this.fetchImpl(`${config.baseUrl}/sessions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-studio-browser-secret': config.secret },
        body: JSON.stringify({ url: target, ownerId }),
        cache: 'no-store',
        signal: AbortSignal.timeout(60_000),
      }),
      'Studio Browser could not start a session',
    );
    return { id: payload.id, token: payload.token, restored: payload.restored === true, url: payload.url };
  }

  private sessionHeaders(session: BrowserSession) {
    return { Authorization: `Bearer ${session.token}` };
  }

  async snapshot(session: BrowserSession): Promise<BrowserSnapshot> {
    const config = await this.config();
    if (!config) throw new EnvatoSessionError('ENVATO_BROWSER_SERVICE_NOT_CONFIGURED');
    return this.readJson<BrowserSnapshot>(
      await this.fetchImpl(`${config.baseUrl}/sessions/${session.id}/snapshot`, {
        headers: this.sessionHeaders(session),
        cache: 'no-store',
        signal: AbortSignal.timeout(30_000),
      }),
      'Studio Browser could not snapshot the page',
    );
  }

  async actions(session: BrowserSession, actions: Array<Record<string, unknown>>): Promise<void> {
    const config = await this.config();
    if (!config) throw new EnvatoSessionError('ENVATO_BROWSER_SERVICE_NOT_CONFIGURED');
    await this.readJson(
      await this.fetchImpl(`${config.baseUrl}/sessions/${session.id}/actions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...this.sessionHeaders(session) },
        body: JSON.stringify({ actions }),
        cache: 'no-store',
        signal: AbortSignal.timeout(45_000),
      }),
      'Studio Browser could not run the actions',
    );
  }

  async listDownloads(session: BrowserSession): Promise<Array<{ id?: string; fileName?: string; status?: string; size?: number }>> {
    const config = await this.config();
    if (!config) throw new EnvatoSessionError('ENVATO_BROWSER_SERVICE_NOT_CONFIGURED');
    const payload = await this.readJson<{ downloads?: Array<{ id?: string; fileName?: string; status?: string; size?: number }> }>(
      await this.fetchImpl(`${config.baseUrl}/sessions/${session.id}/downloads`, {
        headers: this.sessionHeaders(session),
        cache: 'no-store',
        signal: AbortSignal.timeout(20_000),
      }),
      'Studio Browser could not list downloads',
    );
    return payload.downloads ?? [];
  }

  async fetchDownload(session: BrowserSession, downloadId: string): Promise<Uint8Array> {
    const config = await this.config();
    if (!config) throw new EnvatoSessionError('ENVATO_BROWSER_SERVICE_NOT_CONFIGURED');
    const response = await this.fetchImpl(
      `${config.baseUrl}/sessions/${session.id}/file?id=${encodeURIComponent(downloadId)}`,
      { headers: this.sessionHeaders(session), cache: 'no-store', signal: AbortSignal.timeout(120_000) },
    );
    if (!response.ok) throw new EnvatoSessionError(`ENVATO_DOWNLOAD_HTTP_${response.status}`, response.status >= 500);
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (!bytes.byteLength) throw new EnvatoSessionError('ENVATO_DOWNLOAD_EMPTY');
    return bytes;
  }

  async closeSession(session: BrowserSession): Promise<void> {
    const config = await this.config();
    if (!config) return;
    await this.fetchImpl(`${config.baseUrl}/sessions/${session.id}`, {
      method: 'DELETE',
      headers: this.sessionHeaders(session),
      signal: AbortSignal.timeout(10_000),
    }).catch(() => undefined);
  }
}

export type EnvatoSnapshotClassification = {
  authenticated: boolean;
  signInCtaPresent: boolean;
  accountControlPresent: boolean;
  finalUrl: string;
};

/** Decide, from the page the restored session actually landed on, whether
 * the held login authenticated. A sign-in call-to-action among the controls
 * or a landing on a sign-in path means it did not — regardless of what the
 * session restore reported. */
export function classifyEnvatoSnapshot(snapshot: BrowserSnapshot): EnvatoSnapshotClassification {
  const controls = snapshot.controls ?? [];
  const signInCtaPresent = controls.some((control) => {
    const name = (control.name ?? '').trim().toLowerCase();
    return (name === 'sign in' || name === 'log in') && !control.disabled;
  });
  const accountControlPresent = controls.some((control) => {
    const name = (control.name ?? '').trim().toLowerCase();
    const href = (control.href ?? '').toLowerCase();
    if (/create|sign|log/.test(name)) return false;
    return /account|avatar|profile/.test(name) || href.includes('/account');
  });
  const finalUrl = snapshot.url ?? '';
  let host = '';
  let path = '';
  try {
    const url = new URL(finalUrl);
    host = url.hostname.toLowerCase();
    path = url.pathname.toLowerCase();
  } catch {
    /* an unparseable landing URL is not an authenticated surface */
  }
  const onEnvato = host === 'envato.com' || host.endsWith('.envato.com');
  const onSignInPath = /sign[-_ ]?in|log[-_ ]?in|\/auth\//.test(path);
  return {
    authenticated:
      onEnvato && !onSignInPath && !signInCtaPresent &&
      (accountControlPresent || path.startsWith('/workspaces') || path.startsWith('/downloads')),
    signInCtaPresent,
    accountControlPresent,
    finalUrl,
  };
}

export type EnvatoSessionVerdict = {
  state: 'authenticated' | 'no_session' | 'not_authenticated' | 'not_configured' | 'service_error';
  evidence: Record<string, unknown>;
};

/** The per-run gate for the Envato channel: open a session for the run's
 * owner and prove the held login still authenticates before any scene is
 * attempted through it. */
export async function verifyEnvatoHeldSession(
  client: StudioBrowserClient,
  ownerId: string,
  target = 'https://app.envato.com/workspaces',
): Promise<EnvatoSessionVerdict> {
  if (!(await client.configured())) return { state: 'not_configured', evidence: {} };
  let session: BrowserSession | null = null;
  try {
    session = await client.createSession(ownerId, target);
    if (!session.restored) {
      return { state: 'no_session', evidence: { restored: false, checkedAt: new Date().toISOString() } };
    }
    const snapshot = await client.snapshot(session);
    const classification = classifyEnvatoSnapshot(snapshot);
    return {
      state: classification.authenticated ? 'authenticated' : 'not_authenticated',
      evidence: { restored: true, ...classification, checkedAt: new Date().toISOString() },
    };
  } catch (error) {
    return {
      state: 'service_error',
      evidence: { error: error instanceof Error ? error.message : String(error), checkedAt: new Date().toISOString() },
    };
  } finally {
    if (session) await client.closeSession(session);
  }
}

export type EnvatoSessionTouch = EnvatoSessionVerdict & {
  /** True only when the session authenticated AND the keep-alive visit
   * completed — i.e. the service had the chance to checkpoint refreshed
   * cookies back into the encrypted provider-session store. */
  touched: boolean;
  pagesVisited: string[];
};

/** Authenticated surfaces the keep-alive touch visits, in order. Visiting
 * them makes Envato rotate/renew the session cookies; the Studio browser
 * service checkpoints the provider state after actions and persists it
 * again when the session closes (destroySession → saveBrowserWorkspace),
 * so a touch renews the held login server-side — no human, no password. */
export const ENVATO_KEEPALIVE_PAGES = [
  'https://app.envato.com/workspaces',
  'https://app.envato.com/downloads',
];

/**
 * The self-heal half of the held-session design: open the held session,
 * prove it still authenticates, then walk its authenticated pages so the
 * refreshed cookies are checkpointed back into the store before close.
 *
 * A touch can only renew a session that still authenticates. When the
 * restored state already lands on sign-in, the touch reports the verdict
 * honestly (touched=false) — renewing a fully expired login is the one
 * step that needs a human sign-in to re-seed the store, and no amount of
 * touching disguises that.
 */
export async function touchEnvatoHeldSession(
  client: StudioBrowserClient,
  ownerId: string,
): Promise<EnvatoSessionTouch> {
  const checkedAt = () => new Date().toISOString();
  if (!(await client.configured())) {
    return { state: 'not_configured', evidence: { checkedAt: checkedAt() }, touched: false, pagesVisited: [] };
  }
  let session: BrowserSession | null = null;
  try {
    session = await client.createSession(ownerId, ENVATO_KEEPALIVE_PAGES[0]);
    if (!session.restored) {
      return {
        state: 'no_session',
        evidence: { restored: false, checkedAt: checkedAt() },
        touched: false,
        pagesVisited: [],
      };
    }
    const landing = await client.snapshot(session);
    const first = classifyEnvatoSnapshot(landing);
    if (!first.authenticated) {
      return {
        state: 'not_authenticated',
        evidence: { restored: true, ...first, checkedAt: checkedAt() },
        touched: false,
        pagesVisited: [],
      };
    }
    const pagesVisited = [first.finalUrl];
    for (const target of ENVATO_KEEPALIVE_PAGES.slice(1)) {
      await client.actions(session, [
        { type: 'navigate', url: target },
        { type: 'wait', ms: 1500 },
      ]);
      const visited = await client.snapshot(session);
      pagesVisited.push(visited.url ?? target);
    }
    const finalSnapshot = await client.snapshot(session);
    const finalClassification = classifyEnvatoSnapshot(finalSnapshot);
    return {
      state: finalClassification.authenticated ? 'authenticated' : 'not_authenticated',
      evidence: { restored: true, ...finalClassification, checkedAt: checkedAt() },
      touched: finalClassification.authenticated,
      pagesVisited,
    };
  } catch (error) {
    return {
      state: 'service_error',
      evidence: {
        error: error instanceof Error ? error.message : String(error),
        checkedAt: checkedAt(),
      },
      touched: false,
      pagesVisited: [],
    };
  } finally {
    if (session) await client.closeSession(session);
  }
}

const NAV_HREF_EXCLUDES = [
  '/workspaces',
  '/downloads',
  '/account',
  '/generate',
  '/settings',
  '/billing',
  '/support',
  '/help',
  '/sign-in',
  '/log-in',
];

function itemCandidatesFromSnapshot(
  snapshot: BrowserSnapshot,
  stage: string | undefined,
  visualRequirement: string,
  usedItemIds: ReadonlySet<string>,
): MediaCandidate[] {
  const candidates: MediaCandidate[] = [];
  for (const control of snapshot.controls ?? []) {
    const href = (control.href ?? '').trim();
    const name = (control.name ?? '').trim();
    if (!href || name.length < 6) continue;
    let url: URL;
    try {
      url = new URL(href);
    } catch {
      continue;
    }
    const host = url.hostname.toLowerCase();
    if (!(host === 'envato.com' || host.endsWith('.envato.com'))) continue;
    if (NAV_HREF_EXCLUDES.some((part) => url.pathname.toLowerCase().includes(part))) continue;
    const itemId = url.pathname.split('/').filter(Boolean).pop() ?? '';
    if (!itemId || usedItemIds.has(`envato:${itemId}`)) continue;
    candidates.push({
      provider: 'envato',
      providerItemId: itemId,
      title: name,
      itemUrl: href,
      downloadUrl: '',
      mimeType: 'video/mp4',
      kind: 'video',
    });
  }
  return candidates;
}

function licenseBannerLine(visibleText: string | undefined): string | null {
  if (!visibleText) return null;
  const line = visibleText
    .split('\n')
    .map((value) => value.trim())
    .find((value) => /licen[cs]e/i.test(value) && value.length >= 8);
  return line ? line.slice(0, 240) : null;
}

/**
 * Acquire one scene through the held Envato session. Fails closed at every
 * gate: no authenticated session, no item whose own page shows license
 * detail and a download control, no completed download — no acquisition.
 */
export class EnvatoSessionAcquirer {
  constructor(private readonly client: StudioBrowserClient) {}

  async acquireScene(input: {
    ownerId: string;
    workspaceTarget?: string;
    scene: SceneMediaIntake;
    queries: string[];
    usedItemIds: ReadonlySet<string>;
  }): Promise<AcquiredAsset> {
    const target = input.workspaceTarget || 'https://app.envato.com/workspaces';
    const session = await this.client.createSession(input.ownerId, target);
    try {
      const landing = await this.client.snapshot(session);
      const classification = classifyEnvatoSnapshot(landing);
      if (!classification.authenticated) {
        throw new EnvatoSessionError(
          classification.signInCtaPresent || /sign[-_ ]?in/.test(classification.finalUrl)
            ? 'ENVATO_SESSION_NOT_AUTHENTICATED'
            : 'ENVATO_SESSION_NOT_RESTORED',
        );
      }
      for (const query of input.queries) {
        const searchInput = (landing.controls ?? []).find((control) => {
          const label = `${control.name ?? ''} ${control.placeholder ?? ''}`.toLowerCase();
          return /search/.test(label) && !control.disabled;
        });
        if (!searchInput) throw new EnvatoSessionError('ENVATO_SEARCH_CONTROL_NOT_FOUND');
        await this.client.actions(session, [
          { type: 'fill_ref', ref: searchInput.ref, text: query },
          { type: 'press_ref', ref: searchInput.ref, key: 'Enter' },
          { type: 'wait', ms: 2500 },
        ]);
        const results = await this.client.snapshot(session);
        const candidates = itemCandidatesFromSnapshot(
          results,
          input.scene.stage,
          input.scene.visualRequirement,
          input.usedItemIds,
        );
        const match = matchSceneCandidates({
          visualRequirement: input.scene.visualRequirement,
          stage: input.scene.stage,
          candidates,
          usedItemIds: input.usedItemIds,
        });
        if (!match) continue;
        const itemControl = (results.controls ?? []).find(
          (control) => (control.href ?? '').trim() === match.candidate.itemUrl,
        );
        if (!itemControl) continue;
        await this.client.actions(session, [
          { type: 'click_ref', ref: itemControl.ref },
          { type: 'wait', ms: 2500 },
        ]);
        const itemPage = await this.client.snapshot(session);
        const banner = licenseBannerLine(itemPage.visibleText);
        const downloadControl = (itemPage.controls ?? []).find((control) => {
          const name = (control.name ?? '').trim().toLowerCase();
          return /^download/.test(name) && !control.disabled;
        });
        // The item's own page must show its license detail and offer the
        // download. Anything less is not the observed evidence the flow
        // requires, and this item is skipped rather than assumed licensed.
        if (!banner || !downloadControl) continue;
        const itemUrl = itemPage.url ?? match.candidate.itemUrl;
        const itemId =
          new URL(itemUrl).pathname.split('/').filter(Boolean).pop() ?? match.candidate.providerItemId;
        const before = new Set(
          (await this.client.listDownloads(session)).map((entry) => entry.id ?? entry.fileName ?? ''),
        );
        await this.client.actions(session, [
          { type: 'click_ref', ref: downloadControl.ref },
          { type: 'wait', ms: 1500 },
        ]);
        const deadline = Date.now() + 90_000;
        let download: { id?: string; fileName?: string; status?: string } | undefined;
        while (Date.now() < deadline) {
          const entries = await this.client.listDownloads(session);
          download = entries.find(
            (entry) =>
              entry.status === 'ready' &&
              !before.has(entry.id ?? entry.fileName ?? '') &&
              Boolean(entry.id),
          );
          if (download) break;
          await new Promise((resolve) => setTimeout(resolve, 3000));
        }
        if (!download?.id) throw new EnvatoSessionError('ENVATO_DOWNLOAD_TIMEOUT', true);
        const bytes = await this.client.fetchDownload(session, download.id);
        const fileName = (download.fileName ?? '').toLowerCase();
        const mimeType = fileName.endsWith('.mov')
          ? 'video/quicktime'
          : fileName.endsWith('.webm')
            ? 'video/webm'
            : fileName.endsWith('.png')
              ? 'image/png'
              : fileName.endsWith('.jpg') || fileName.endsWith('.jpeg')
                ? 'image/jpeg'
                : 'video/mp4';
        return {
          candidate: {
            ...match.candidate,
            providerItemId: itemId,
            itemUrl,
            title: (itemPage.title ?? match.candidate.title).trim() || match.candidate.title,
            mimeType,
            kind: mimeType.startsWith('image/') ? 'image' : 'video',
          },
          bytes,
          mimeType,
          license: {
            provider: 'envato',
            itemId,
            itemUrl,
            licenseObservedAt: new Date().toISOString(),
            licenseVerificationStatus: 'verified_item_detail_banner',
            licenseBanner: banner,
            workspaceTarget: target,
            source: 'server-envato-session',
          },
        };
      }
      throw new EnvatoSessionError('ENVATO_NAV_NO_MATCH');
    } finally {
      await this.client.closeSession(session);
    }
  }
}
