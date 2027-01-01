import { describe, it, expect } from 'vitest';
import { createSupabaseMock } from '@/lib/test-helpers';
import { handleContactInquiry } from '@/app/api/tax/contact/route';

// Mock the global fetch to avoid real API calls
const mockFetch = vi.fn();
global.fetch = mockFetch;

vi.mock('@/lib/supabase', () => ({
  createClient: vi.fn(),
});

vi.mock('@/lib/rate-limit', () => ({
  applyRateLimit: vi.fn().mockResolvedValue(true),
});

describe('Supersonic National Dashboard - Contact Inquiry', () => {
  it('should allow contact inquiries from any state, not just Indiana', async () => {
    const mockSupabase = createSupabaseMock();
    const mockRequest = new Request('https://example.com/api/tax/contact', {
      method: 'POST',
      body: JSON.stringify({
        message: 'Test inquiry',
        email: 'test@example.com',
        name: 'Test User',
      }),
      headers: { 'Content-Type': 'application/json' },
    });

    // Mock successful database insertion
    mockSupabase.from.mockReturnValue({
      insert: vi.fn().mockResolvedValue({ data: { id: 'inquiry-123' }, error: null }),
      select: vi.fn().mockReturnValue({ single: vi.fn().mockResolvedValue({ data: null, error: null }) }),
    });

    const response = await handleContactInquiry(mockRequest, { supabase: mockSupabase });
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.id).toBe('inquiry-123');
    // Ensure the officeCode is not hardcoded to SFC-IND-001
    expect(body.payload).not.toContain('SFC-IND-001');
  });
});