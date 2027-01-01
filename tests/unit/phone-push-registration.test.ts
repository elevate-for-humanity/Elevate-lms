import { afterEach, expect, it, vi } from 'vitest';
import { phonePushRegistration } from '@/lib/phone/push-registration';

afterEach(() => vi.unstubAllGlobals());

it('uses the dedicated phone registration even when Admin is already ready', async () => {
  const phone = { active: { state: 'activated' } };
  const admin = { scope: 'https://admin.example/' };
  const register = vi.fn().mockResolvedValue(phone);
  vi.stubGlobal('window', { location: { pathname: '/phone/dial-pad', origin: 'https://phone.elevateforhumanity.org' } });
  vi.stubGlobal('navigator', { serviceWorker: { register, ready: Promise.resolve(admin) } });
  expect(await phonePushRegistration()).toBe(phone);
  expect(register).toHaveBeenCalledWith('/sw-phone.js', { scope: '/phone/', updateViaCache: 'none' });
});

it('does not register the phone worker on the Admin configuration surface', async () => {
  const admin = { scope: 'https://admin.elevateforhumanity.org/' };
  const register = vi.fn();
  vi.stubGlobal('window', { location: { pathname: '/phone/dial-pad', origin: 'https://admin.elevateforhumanity.org' } });
  vi.stubGlobal('navigator', { serviceWorker: { register, ready: Promise.resolve(admin) } });
  expect(await phonePushRegistration()).toBe(admin);
  expect(register).not.toHaveBeenCalled();
});

it('preserves the existing registration outside the standalone phone scope', async () => {
  const lms = { scope: 'https://lms.example/' };
  const register = vi.fn();
  vi.stubGlobal('window', { location: { pathname: '/communications/phone' } });
  vi.stubGlobal('navigator', { serviceWorker: { register, ready: Promise.resolve(lms) } });
  expect(await phonePushRegistration()).toBe(lms);
  expect(register).not.toHaveBeenCalled();
});

it('waits for its own worker to activate rather than returning the Admin worker', async () => {
  const worker = new EventTarget() as EventTarget & { state: string };
  worker.state = 'installing';
  const phone = { installing: worker };
  vi.stubGlobal('window', { location: { pathname: '/phone/dial-pad', origin: 'https://phone.elevateforhumanity.org' } });
  vi.stubGlobal('navigator', { serviceWorker: { register: vi.fn().mockResolvedValue(phone) } });
  const pending = phonePushRegistration();
  await Promise.resolve();
  worker.state = 'activated';
  worker.dispatchEvent(new Event('statechange'));
  expect(await pending).toBe(phone);
});
