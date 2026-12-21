import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { ParisCareerGuide } from '@/components/career/ParisCareerGuide';

afterEach(() => { cleanup(); localStorage.clear(); });
it('makes every journey step a real link, including the current dashboard step', () => {
  render(<ParisCareerGuide current="dashboard" />);
  const links = screen.getAllByRole('link');
  expect(links).toHaveLength(10);
  expect(screen.getByRole('link', { name: '2. Your dashboard' })).toHaveAttribute('href', '/lms/dashboard');
  expect(screen.getByRole('link', { name: '2. Your dashboard' })).toHaveAttribute('aria-current', 'step');
  expect(screen.getByRole('link', { name: '3. Your email box' })).toHaveAttribute('href', '/communications/email');
  expect(screen.getByRole('link', { name: '5. Your courses and workbook' })).toHaveAttribute('href', '/lms/courses');
  expect(screen.getByRole('link', { name: '6. Upload your credential' })).toHaveAttribute('href', '/lms/certification/upload');
});
