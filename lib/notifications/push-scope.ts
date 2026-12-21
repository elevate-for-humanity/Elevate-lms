import { PWA_APPLICATIONS, type PwaApplication } from '@/lib/pwa/registry';

/**
 * Push subscription scoping (shell audit P3/M1).
 *
 * A subscription belongs to exactly one installed app. The app is derived
 * server-side from the registering request's Origin/Referer against the PWA
 * registry — never trusted from the request body — so a call-wake can only
 * reach the phone app, mail alerts only Elevate Mail, and student alerts
 * only Admin/LMS. Rows registered before scoping existed carry app='unknown'
 * and are excluded from every app-scoped send until the device re-registers.
 */
export type PushApp = PwaApplication | 'unknown';

export const PUSH_APPS = Object.keys(PWA_APPLICATIONS) as PwaApplication[];

/** Origins each app may register from. Phone and Mail share the Admin origin. */
const APP_ORIGINS: Record<PwaApplication, string[]> = {
  admin: ['https://admin.elevateforhumanity.org'],
  lms: ['https://app.elevateforhumanity.org'],
  marketing: ['https://www.elevateforhumanity.org', 'https://elevateforhumanity.org'],
  mail: ['https://admin.elevateforhumanity.org'],
  phone: [
    'https://phone.elevateforhumanity.org',
    'https://admin.elevateforhumanity.org',
  ],
  'dev-studio': ['https://admin.elevateforhumanity.org'],
};

export type PushRegistrationScope = {
  app: PushApp;
  origin: string | null;
  scope: string | null;
};

/**
 * Derive the registering app from Origin + Referer. The scoped apps that
 * share the Admin origin (mail /mail/, phone /phone/, dev-studio /studio/)
 * are distinguished by the referer path inside their registry scope; a bare
 * Admin-origin registration is the Admin app itself.
 */
export function derivePushScope(
  originHeader: string | null,
  refererHeader: string | null,
): PushRegistrationScope {
  let origin: string | null = null;
  let referer: URL | null = null;
  try {
    if (originHeader) origin = new URL(originHeader).origin;
  } catch { /* fall through to referer */ }
  try {
    if (refererHeader) referer = new URL(refererHeader);
  } catch { /* unusable referer */ }
  if (!origin && referer) origin = referer.origin;
  if (!origin) return { app: 'unknown', origin: null, scope: null };

  const candidates = PUSH_APPS.filter((app) => APP_ORIGINS[app].includes(origin!));
  if (!candidates.length) return { app: 'unknown', origin, scope: null };

  // Longest registry scope that contains the referer path wins, so
  // /phone/* beats the Admin root scope on the shared origin.
  const path = referer && referer.origin === origin ? referer.pathname : '/';
  const scoped = candidates
    .filter((app) => path.startsWith(PWA_APPLICATIONS[app].scope) || path === PWA_APPLICATIONS[app].scope.replace(/\/$/, ''))
    .sort((a, b) => PWA_APPLICATIONS[b].scope.length - PWA_APPLICATIONS[a].scope.length);
  const app = scoped[0] ?? candidates[0];
  return { app, origin, scope: PWA_APPLICATIONS[app].scope };
}

/** Which apps may receive an alert kind. 'unknown' is never included. */
export function appsForAlertKind(kind: string | null | undefined): PwaApplication[] {
  switch (kind) {
    case 'call':
    case 'missed_call':
    case 'voicemail':
    case 'incoming_call':
    case 'text':
      return ['phone'];
    case 'email':
      return ['mail', 'admin', 'lms'];
    default:
      // Student sign-in/out, inactivity and general notices belong to the
      // staff/student apps, never to Phone or Mail.
      return ['admin', 'lms'];
  }
}

/** In-memory filter mirroring the SQL `.in('app', …)` used by senders. */
export function subscriptionMatchesApps(
  row: { app?: string | null },
  apps: readonly string[],
): boolean {
  return typeof row.app === 'string' && apps.includes(row.app);
}
