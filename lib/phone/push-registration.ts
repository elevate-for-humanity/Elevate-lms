import { PWA_APPLICATIONS } from '@/lib/pwa/registry';

export async function phonePushRegistration(): Promise<ServiceWorkerRegistration> {
  // The dedicated registration belongs to the standalone phone app only.
  // Everywhere else the ambient registration is preserved untouched.
  if (!window.location.pathname.startsWith('/phone/') || !phoneOrigins.has(window.location.origin)) {
    return navigator.serviceWorker.ready;
  }
  const config = PWA_APPLICATIONS.phone;
  const registration = await navigator.serviceWorker.register(config.workerPath, {
    scope: config.scope,
    updateViaCache: 'none',
  });
  if (registration.active?.state === 'activated') return registration;
  const worker = registration.installing ?? registration.waiting ?? registration.active;
  if (!worker) throw new Error('The phone notification worker is unavailable.');
  await new Promise<void>((resolve, reject) => {
    const finish = (error?: Error) => {
      clearTimeout(timeout);
      worker.removeEventListener('statechange', check);
      if (error) reject(error);
      else resolve();
    };
    const check = () => {
      if (worker.state === 'activated') finish();
      else if (worker.state === 'redundant') finish(new Error('The phone notification worker could not activate.'));
    };
    const timeout = setTimeout(() => finish(new Error('The phone notification worker timed out.')), 15_000);
    worker.addEventListener('statechange', check);
    check();
  });
  return registration;
}

const phoneDeviceEndpoint = '/api/notifications/device';
// The Elevate Phone app lives on exactly one origin — the standalone app
// at phone.elevateforhumanity.org. The Admin /phone surface is the
// configuration surface for the same system; it must not register the
// phone worker or hold phone push subscriptions, or the browser treats
// it as a second installable phone app.
const phoneOrigins = new Set(['https://phone.elevateforhumanity.org']);

export function isStandalonePhonePath(path: string) {
  return path.startsWith(PWA_APPLICATIONS.phone.scope);
}

function dedicatedPhoneRegistration(registration: ServiceWorkerRegistration, origin: string) {
  const config = PWA_APPLICATIONS.phone;
  return phoneOrigins.has(origin) &&
    registration.scope === new URL(config.scope, origin).href &&
    registration.active?.state === 'activated' &&
    registration.active.scriptURL === new URL(config.workerPath, origin).href;
}

type PhoneSubscriptionEnvironment = {
  serviceWorker: Pick<ServiceWorkerContainer, 'getRegistration'>;
  fetch: typeof fetch;
  origin: string;
  pathname: string;
  permission: NotificationPermission;
};

function browserPhoneSubscriptionEnvironment(): PhoneSubscriptionEnvironment | null {
  if (!('Notification' in window) || !('serviceWorker' in navigator)) return null;
  return {
    serviceWorker: navigator.serviceWorker,
    fetch: fetch.bind(globalThis),
    origin: window.location.origin,
    pathname: window.location.pathname,
    permission: Notification.permission,
  };
}

async function savePhoneDeviceSubscription(
  subscription: PushSubscription, environment: PhoneSubscriptionEnvironment, signal?: AbortSignal,
) {
  if (signal?.aborted) return false;
  const response = await environment.fetch(phoneDeviceEndpoint, {
    method: 'POST',
    credentials: 'same-origin',
    redirect: 'error',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(subscription.toJSON()),
    signal,
  });
  const receipt = await response.json().catch(() => null);
  if (signal?.aborted) return false;
  if (!response.ok || receipt?.success !== true) {
    throw new Error('Phone alerts are not registered on the server. Retry to finish setup.');
  }
  return true;
}

/** Local UI hint only: a browser subscription says nothing about the signed-in owner. */
export async function hasLocalStandalonePhoneSubscription(
  readOnly: boolean, signal?: AbortSignal, suppliedEnvironment?: PhoneSubscriptionEnvironment,
) {
  if (readOnly || signal?.aborted) return false;
  const environment = suppliedEnvironment ?? browserPhoneSubscriptionEnvironment();
  if (!environment || environment.permission !== 'granted' ||
      !isStandalonePhonePath(environment.pathname) || !phoneOrigins.has(environment.origin)) return false;
  const registration = await environment.serviceWorker.getRegistration(
    new URL(PWA_APPLICATIONS.phone.scope, environment.origin).href,
  );
  if (signal?.aborted || !registration || !dedicatedPhoneRegistration(registration, environment.origin)) return false;
  const subscription = await registration.pushManager.getSubscription();
  return !signal?.aborted && Boolean(subscription);
}

/** Explicit enable may create a subscription; retries reuse any existing browser subscription. */
export async function enableStandalonePhoneSubscription(
  signal: AbortSignal,
  applicationServerKey: () => BufferSource,
  suppliedEnvironment?: PhoneSubscriptionEnvironment,
) {
  const environment = suppliedEnvironment ?? browserPhoneSubscriptionEnvironment();
  if (!environment || !phoneOrigins.has(environment.origin) ||
      !isStandalonePhonePath(environment.pathname) || environment.permission !== 'granted') {
    throw new Error('Phone alerts can only be enabled from the signed-in Phone app.');
  }
  if (signal.aborted) return false;
  const currentRegistration = await environment.serviceWorker.getRegistration(
    new URL(PWA_APPLICATIONS.phone.scope, environment.origin).href,
  );
  if (signal.aborted) return false;
  const registration = currentRegistration && dedicatedPhoneRegistration(currentRegistration, environment.origin)
    ? currentRegistration : await phonePushRegistration();
  if (signal.aborted) return false;
  if (!dedicatedPhoneRegistration(registration, environment.origin))
    throw new Error('The dedicated phone notification worker could not be verified.');
  const existing = await registration.pushManager.getSubscription();
  if (signal.aborted) return false;
  const subscription = existing ?? await registration.pushManager.subscribe({
    userVisibleOnly: true, applicationServerKey: applicationServerKey(),
  });
  return savePhoneDeviceSubscription(subscription, environment, signal);
}
