import { vi, describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { StoreCheckoutCancelPage } from '@/app/store/checkout/cancel/page';

// Mock the necessary modules
vi.mock('next/navigation', () => ({
  redirect: vi.fn(),
}));

vi.mock('@/lib/supabase/client', () => ({
  createBrowserClient: vi.fn().mockReturnValue({
    from: vi.fn().mockReturnThis(),
    select: vi.fn().mockResolvedValue({ data: [], error: null }),
  }),
}));

vi.mock('react', async () => {
  const actual = await vi.importActual('react');
  return {
    ...actual,
    useState: vi.fn((initial) => [initial, vi.fn()]),
    useEffect: vi.fn(),
  };
});

vi.mock('@/hooks/useSafeSearchParams', () => ({
  useSafeSearchParams: vi.fn().mockReturnValue({
    get: vi.fn().mockReturnValue(null),
  }),
}));

describe('StoreCheckoutCancelPage', () => {
  it('renders cancellation message and links correctly', () => {
    render(<StoreCheckoutCancelPage />);

    // Check for the cancellation message
    expect(screen.getByText('Checkout Cancelled')).toBeInTheDocument();
    expect(
      screen.getByText(
        'Your payment was not processed. No charges have been made.'
      )
    ).toBeInTheDocument();

    // Check for the "Return to Product" link
    expect(screen.getByText('Return to Product')).toBeInTheDocument();

    // Check for the "Browse Store" link
    expect(screen.getByText('Browse Store')).toBeInTheDocument();

    // Check for the "Need Help?" link
    expect(screen.getByText('Need Help?')).toBeInTheDocument();
  });
});