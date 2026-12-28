import { cleanup, render, screen, act } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { PhoneInstallFlow } from '@/components/pwa/PhoneInstallFlow';

const state = vi.hoisted(() => ({ props: vi.fn() }));
vi.mock('@/components/pwa/PwaInstallButton', () => ({ PwaInstallButton: (props: any) => { state.props(props); return <button>{props.label}</button>; } }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('offers the Phone prompt and opens the provisioned dial pad only after install confirmation', () => {
  const assign = vi.fn();
  vi.stubGlobal('location', { assign });
  render(<PhoneInstallFlow />);
  expect(screen.getByRole('button', { name: 'Install Phone' })).toBeTruthy();
  expect(state.props).toHaveBeenCalledWith(expect.objectContaining({ standaloneIsInstallationEvidence: false }));
  expect(screen.getByRole('link', { name: 'Open Phone' }).getAttribute('href')).toBe('/phone/dial-pad');
  expect(assign).not.toHaveBeenCalled();
  act(() => window.dispatchEvent(new Event('appinstalled')));
  expect(assign).toHaveBeenCalledWith('/phone/dial-pad');
});

it('the dashboard exposes one clearly named canonical Phone install action', () => {
  const dashboard = readFileSync('apps/admin/app/dashboard/page.tsx', 'utf8');
  expect(dashboard).toContain('href="https://phone.elevateforhumanity.org/phone/install"');
  expect(dashboard.match(/Install Phone ·/g)).toHaveLength(1);
  expect(readFileSync('components/admin/dashboard/PwaInstallCenter.tsx', 'utf8')).toContain("installHref: 'https://phone.elevateforhumanity.org/phone/install'");
  expect(readFileSync('apps/admin/app/phone/layout.tsx', 'utf8')).toContain("manifest: '/manifest-phone.json'");
});
