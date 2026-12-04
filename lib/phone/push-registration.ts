import { PWA_APPLICATIONS } from '@/lib/pwa/registry';

export async function phonePushRegistration(): Promise<ServiceWorkerRegistration> {
  if (!window.location.pathname.startsWith('/phone/')) return navigator.serviceWorker.ready;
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
