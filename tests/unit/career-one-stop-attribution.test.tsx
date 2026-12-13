import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import CareerOneStopAttribution from '@/components/careers/CareerOneStopAttribution';

afterEach(() => {
  cleanup();
});

it('serves the official CareerOneStop logo from local assets, never a hotlink', () => {
  // Regression (release 6183c724): the logo was hotlinked from
  // careeronestop.org, whose CDN answers hotlinked requests with HTTP 403,
  // so the attribution image never decoded on /jobs or /career-services —
  // for the release acceptance browsers or for real visitors. The official
  // asset is vendored under each app's public/images instead.
  render(<CareerOneStopAttribution />);
  const logo = screen.getByRole('img', { name: 'CareerOneStop' });
  expect(logo.getAttribute('src')).toBe('/images/careeronestop-logo.png');
  expect(logo.getAttribute('src')).not.toMatch(/^https?:\/\//);
  const link = screen.getByRole('link', { name: 'CareerOneStop' });
  expect(link).toHaveAttribute('href', 'https://www.careeronestop.org');
  expect(screen.getByText(/powered in part by CareerOneStop/)).toBeVisible();
});
