// Device kind for phone priority (Fix 1).
//
// A "mobile" device is the owner's phone — a mobile browser or the installed
// PWA. A "desktop" device is a desktop browser. Two rules follow from the
// kind:
//
// - The dialplan rings mobile devices first: when any mobile device is
//   registered, desktop contacts are not dialled at all, so a desktop tab
//   left open can never answer before the phone.
// - The background receiver does not auto-register a ringing endpoint on a
//   desktop browser at all, unless the owner explicitly enabled it for that
//   browser (see desktopAutoRingEnabled).
//
// Anything unclassifiable is "desktop": the safe default is secondary,
// never primary. The kind is advisory classification from the enrolling
// browser, not an authorization claim — the provisioner accepts only the
// fixed vocabulary and defaults anything else to desktop.

export type PhoneDeviceKind = 'mobile' | 'desktop';

const PHONE_DEVICE_KINDS = new Set<string>(['mobile', 'desktop']);

/** Fixed-vocabulary parse: anything outside the vocabulary is 'desktop'. */
export function parsePhoneDeviceKind(value: unknown): PhoneDeviceKind {
  return typeof value === 'string' && PHONE_DEVICE_KINDS.has(value)
    ? (value as PhoneDeviceKind)
    : 'desktop';
}

export type DeviceKindEnvironment = {
  matchMedia?: (query: string) => { matches: boolean };
  userAgent?: string;
};

function liveEnvironment(): DeviceKindEnvironment {
  const globalWindow = (
    globalThis as {
      window?: {
        matchMedia?: (query: string) => { matches: boolean };
        navigator?: { userAgent?: string };
      };
    }
  ).window;
  const navigatorUserAgent = (
    globalThis as { navigator?: { userAgent?: string } }
  ).navigator?.userAgent;
  return {
    matchMedia: globalWindow?.matchMedia
      ? (query: string) => globalWindow.matchMedia!(query)
      : undefined,
    userAgent: globalWindow?.navigator?.userAgent ?? navigatorUserAgent,
  };
}

/**
 * Classify this browser. A coarse pointer (touch) or a mobile user agent
 * means the phone; anything else is a desktop browser. Defaults to the live
 * window/navigator; pass an environment to classify a fake one in tests.
 * A matchMedia failure never breaks the phone: it falls through to the
 * user-agent check, which still defaults to desktop when unknown.
 */
export function detectDeviceKind(
  environment: DeviceKindEnvironment = liveEnvironment(),
): PhoneDeviceKind {
  try {
    if (environment.matchMedia?.('(pointer: coarse)').matches) return 'mobile';
  } catch {
    // Fall through to the user-agent check below.
  }
  return /Android|iPhone|iPad|iPod|Mobile/i.test(environment.userAgent || '')
    ? 'mobile'
    : 'desktop';
}

export type DeviceKindStorage = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
};

function liveStorage(): DeviceKindStorage | null {
  try {
    return (
      (globalThis as { window?: { localStorage?: DeviceKindStorage } }).window
        ?.localStorage ?? null
    );
  } catch {
    return null;
  }
}

// Explicit opt-in for a desktop browser to auto-ring: the background
// receiver stays silent on desktop unless this browser was deliberately
// enabled from the phone settings. Stored per browser, not per account —
// enabling it on one desktop does not enable it on another.
export const DESKTOP_AUTO_RING_STORAGE_KEY = 'elevate-phone-desktop-auto-ring';

export function desktopAutoRingEnabled(
  storage: DeviceKindStorage | null = liveStorage(),
): boolean {
  try {
    return storage?.getItem(DESKTOP_AUTO_RING_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function setDesktopAutoRingEnabled(
  enabled: boolean,
  storage: DeviceKindStorage | null = liveStorage(),
): void {
  try {
    if (!storage) return;
    if (enabled) storage.setItem(DESKTOP_AUTO_RING_STORAGE_KEY, '1');
    else storage.removeItem(DESKTOP_AUTO_RING_STORAGE_KEY);
  } catch {
    // A private-mode storage failure keeps the previous behaviour.
  }
}
