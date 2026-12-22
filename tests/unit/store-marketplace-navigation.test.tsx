import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { StandaloneBuildPackages } from '@/components/store/StandaloneBuildPackages';
import { UnifiedSalesMarketplace } from '@/components/store/UnifiedSalesMarketplace';
import { ROICalculator } from '@/components/store/ROICalculator';
import { IMPLEMENTATION_PACKAGES } from '@/lib/store/implementation-packages';

afterEach(cleanup);

it('finds other buying paths from the default homepage and lets the buyer narrow the results', () => {
  render(<UnifiedSalesMarketplace />);
  const search = screen.getByRole('textbox', { name: 'Search platform capabilities' });
  expect(screen.queryByRole('heading', { name: 'Apprenticeship Management' })).toBeNull();
  fireEvent.change(search, { target: { value: 'apprenticeship' } });
  expect(screen.getByRole('heading', { name: 'Apprenticeship Management' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /Business Platform/ }));
  expect(screen.queryByRole('heading', { name: 'Apprenticeship Management' })).toBeNull();
});

it.each(['LMS', 'learning management system', 'course factory', 'Course Creation & Learning Platform'])(
  'finds the combined course offer when searching for %s',
  (query) => {
    render(<UnifiedSalesMarketplace />);
    fireEvent.change(screen.getByRole('textbox', { name: 'Search platform capabilities' }), {
      target: { value: query },
    });
    expect(screen.getByRole('heading', { name: 'Course Creation & Learning Platform' })).toBeTruthy();
  },
);

it('identifies receipt fields and full-payment package actions by accessible name', () => {
  render(<StandaloneBuildPackages />);
  expect(screen.getByRole('textbox', { name: 'Your name or business name' }).hasAttribute('required')).toBe(true);
  expect(screen.getByRole('textbox', { name: 'Email for receipt' }).getAttribute('type')).toBe('email');
  for (const item of Object.values(IMPLEMENTATION_PACKAGES)) {
    expect(screen.getByRole('button', { name: `Pay in full for ${item.name}` })).toBeTruthy();
    expect(screen.queryByRole('button', { name: (name) => name.toLowerCase().includes(`deposit for ${item.name}`) })).toBeNull();
  }
});

it('models annual subscription recovery and handles smaller programs without negative payback months', () => {
  render(<ROICalculator />);
  expect(screen.getByText('1 mo')).toBeTruthy();
  const students = screen.getByRole('slider', { name: 'Students per Year' });
  fireEvent.change(students, { target: { value: '60' } });
  expect(screen.getByText('$60,000')).toBeTruthy();
  fireEvent.change(students, { target: { value: '10' } });
  fireEvent.change(screen.getByRole('slider', { name: /Hours per Student/ }), { target: { value: '5' } });
  fireEvent.change(screen.getByRole('slider', { name: /Your Cost per Hour/ }), { target: { value: '15' } });
  expect(screen.getByText('No payback')).toBeTruthy();
  fireEvent.change(screen.getByRole('slider', { name: /Platform Cost/ }), { target: { value: '29' } });
  expect(screen.getByText('-$48')).toBeTruthy();
});

it('distinguishes standalone prices, included plans and optional SMS across the marketplace', () => {
  render(<UnifiedSalesMarketplace />);
  expect(screen.getAllByText('Included in Solo · $29/mo plan')).toHaveLength(4);
  expect(screen.getByText('From $29/mo')).toBeTruthy();
  expect(screen.getByText('$15/mo add-on · included in Business and Professional')).toBeTruthy();
  expect(screen.getByText('Included in Business · $59/mo plan')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'View All' }));
  expect(screen.getAllByRole('article')).toHaveLength(24);
  expect(screen.getByText('$130/mo')).toBeTruthy();
});
