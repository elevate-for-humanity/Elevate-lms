import { render, screen, cleanup } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PhoneAppShell } from '@/components/communications/PhoneAppShell';
import { AdminApplicationChrome } from '@/components/admin/AdminApplicationChrome';
let pathname = '/phone/dial-pad';
vi.mock('next/navigation', () => ({ usePathname: () => pathname, useSearchParams: () => new URLSearchParams() }));
vi.mock('@/components/admin/AdminNavShell', () => ({ AdminNavShell: () => <aside>Administrator navigation</aside> }));
vi.mock('@/components/admin/AdminMobileDock', () => ({ AdminMobileDock: () => <nav aria-label="Mobile admin navigation" /> }));
vi.mock('@/components/communications/CommunicationTodos', () => ({ CommunicationTodos: () => <aside>Administrator notices</aside> }));
vi.mock('@/components/communications/DashboardVideoCalls', () => ({ DashboardVideoCalls: () => null }));
afterEach(cleanup);
describe('installed phone navigation', () => {
  it('opens the real communication tools with one selected tab', () => {
    pathname = '/phone/dial-pad';
    render(
      <PhoneAppShell>
        <p>Live dial pad</p>
      </PhoneAppShell>,
    );
    expect(screen.getByText('Live dial pad')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Dial pad' }).getAttribute('aria-current')).toBe(
      'page',
    );
    expect(document.querySelectorAll('[aria-current="page"]').length).toBe(1);
    expect(screen.getByRole('link', { name: 'Texts' }).getAttribute('href')).toBe('/phone/texts');
    expect(screen.getByRole('link', { name: 'Voicemail' }).getAttribute('href')).toBe(
      '/phone/dial-pad#phone-voicemail',
    );
    expect(screen.queryByRole('navigation', { name: 'Mobile admin navigation' })).toBeNull();
  });
  it('keeps Video selected inside a meeting room', () => {
    pathname = '/phone/meetings/room-1';
    render(<PhoneAppShell>Meeting</PhoneAppShell>);
    expect(screen.getByRole('link', { name: 'Video' }).getAttribute('aria-current')).toBe('page');
    expect(screen.getByRole('link', { name: 'Settings' }).getAttribute('aria-current')).toBeNull();
  });
  it('keeps the public install page free of operational navigation', () => {
    pathname = '/phone/install';
    render(<PhoneAppShell>Install</PhoneAppShell>);
    expect(screen.queryByRole('navigation')).toBeNull();
    expect(screen.getByText('Install')).toBeTruthy();
    expect(document.querySelector('[data-elevate-dashboard-shell]')).toBeNull();
    expect(document.querySelector('[data-elevate-dashboard-content]')).toBeNull();
  });
  it.each(['/phone', '/phone/dial-pad', '/phone/inbox', '/phone/meetings/room-1'])(
    'gives %s exactly one dedicated workspace frame inside the shared Admin host',
    (route) => {
      pathname = route;
      render(<AdminApplicationChrome navSections={[]} notices={<aside>Cloud budget notice</aside>}>
        <PhoneAppShell><main><h1>Phone workspace</h1></main></PhoneAppShell>
      </AdminApplicationChrome>);
      const shells = document.querySelectorAll('[data-elevate-dashboard-shell]');
      const frames = document.querySelectorAll('[data-elevate-dashboard-content]');
      expect(shells).toHaveLength(1);
      expect(shells[0].getAttribute('data-elevate-dashboard-shell')).toBe('phone');
      expect(frames).toHaveLength(1);
      expect(frames[0].contains(screen.getByRole('main'))).toBe(true);
      expect(shells[0].contains(screen.getByRole('banner'))).toBe(true);
      expect(shells[0].contains(screen.getByRole('navigation', { name: 'Phone app navigation' }))).toBe(true);
      expect(screen.queryByText('Administrator navigation')).toBeNull();
      expect(screen.queryByText('Administrator notices')).toBeNull();
      expect(screen.queryByText('Cloud budget notice')).toBeNull();
      expect(screen.queryByRole('navigation', { name: 'Mobile admin navigation' })).toBeNull();
    },
  );
});
