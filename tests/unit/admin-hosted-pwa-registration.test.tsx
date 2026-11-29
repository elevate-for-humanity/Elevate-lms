import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AdminHostedPwaRegistration } from '@/components/pwa/AdminHostedPwaRegistration';
let pathname = '/dashboard';
vi.mock('next/navigation', () => ({ usePathname: () => pathname }));
vi.mock('@/components/pwa/CanonicalPwaRegistration', () => ({
  CanonicalPwaRegistration: ({ application }: { application: string }) => (
    <output>{application}</output>
  ),
}));
afterEach(cleanup);
describe('shared-origin worker ownership', () => {
  it('switches one registrar across Admin, Phone and Mail during client navigation', () => {
    pathname = '/dashboard';
    const view = render(<AdminHostedPwaRegistration />);
    expect(screen.getByRole('status').textContent).toBe('admin');
    for (const [path, application] of [
      ['/phone/install', 'phone'],
      ['/phone', 'phone'],
      ['/phone/dial-pad', 'phone'],
      ['/mail', 'mail'],
      ['/mail/install', 'mail'],
      ['/phonebook', 'admin'],
      ['/dashboard', 'admin'],
    ]) {
      pathname = path;
      view.rerender(<AdminHostedPwaRegistration />);
      expect(screen.getByRole('status').textContent).toBe(application);
      expect(screen.getAllByRole('status')).toHaveLength(1);
    }
  });
});
