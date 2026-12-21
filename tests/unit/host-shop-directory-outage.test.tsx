import { expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import HostShopPlacementGuide from '@/components/programs/beauty/HostShopPlacementGuide';
vi.mock('@/lib/programs/host-shop-network', () => ({
  getHostShopNetwork: async () => { throw new Error('PRIVATE_DIRECTORY_FAILURE'); },
}));
it('preserves program and admissions navigation without treating a failed directory as empty', async () => {
  render(await HostShopPlacementGuide({programSlug:'barber-apprenticeship'}));
  expect(screen.getByRole('status')).toHaveTextContent(/temporarily unavailable/i);
  expect(screen.getByRole('link', {name:/contact admissions/i})).toHaveAttribute('href','/contact');
  expect(document.body.textContent).not.toContain('PRIVATE_DIRECTORY_FAILURE');
});
