import { createHash, webcrypto } from 'node:crypto';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { PhoneInstallationCheck } from '@/components/program-holder/PhoneInstallationCheck';

const state = vi.hoisted(() => ({ registration: vi.fn() }));
afterEach(() => { cleanup(); localStorage.clear(); vi.unstubAllGlobals(); });

it('shows only fingerprints for the current installation without changing its subscription', async () => {
  vi.stubGlobal('crypto', webcrypto);
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  vi.stubGlobal('Notification', { permission: 'granted' });
  vi.stubGlobal('navigator', { serviceWorker: { getRegistration: state.registration } });
  const unsubscribe = vi.fn();
  const endpoint = 'https://push.example/private-device-endpoint';
  const device = 'private-local-device-id';
  localStorage.setItem('elevate-program-holder-phone-device', device);
  state.registration.mockResolvedValue({
    scope: new URL('/phone/', location.origin).href,
    active: { scriptURL: new URL('/sw-phone.js', location.origin).href },
    pushManager: { getSubscription: async () => ({ endpoint, unsubscribe }) },
  });
  render(<PhoneInstallationCheck extension="0" />);
  fireEvent.click(screen.getByRole('button', { name: 'Check this phone installation' }));
  const report = await screen.findByRole('status');
  expect(report.textContent).toContain('Assigned extension: 0');
  expect(report.textContent).toContain('Phone worker scope: correct');
  expect(report.textContent).toMatch(/Push subscription fingerprint: [a-f0-9]{64}/);
  expect(report.textContent).toContain(createHash('sha256').update(endpoint).digest('hex'));
  expect(report.textContent).toContain(createHash('sha256').update('asterisk_' + device).digest('hex'));
  expect(report.textContent).not.toContain(endpoint);
  expect(report.textContent).not.toContain(device);
  expect(unsubscribe).not.toHaveBeenCalled();
});

it('reports an absent dedicated worker without installing one or reading a sibling subscription', async () => {
  const register = vi.fn();
  const getSubscription = vi.fn();
  state.registration.mockResolvedValue({ scope: new URL('/', location.origin).href, pushManager: { getSubscription } });
  vi.stubGlobal('navigator', { serviceWorker: { getRegistration: state.registration, register } });
  render(<PhoneInstallationCheck extension="0" />);
  fireEvent.click(screen.getByRole('button', { name: 'Check this phone installation' }));
  expect((await screen.findByRole('status')).textContent).toContain('Dedicated phone worker absent');
  expect(register).not.toHaveBeenCalled();
  expect(getSubscription).not.toHaveBeenCalled();
});
