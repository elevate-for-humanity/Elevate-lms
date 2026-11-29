import { render, screen, cleanup } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PhoneAppShell } from '@/components/communications/PhoneAppShell';
let pathname = '/phone/dial-pad';
vi.mock('next/navigation', () => ({ usePathname: () => pathname }));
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
  });
});
