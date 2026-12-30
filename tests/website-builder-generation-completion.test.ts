import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { _POST } from '../apps/marketing/app/api/apps/website-builder/ai-generate/route';
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { requireAdminClient } from '@/lib/supabase/admin';
import { generateSiteChunked } from '@/lib/website-builder/chunked-site-generation';
import { commitWebsiteDraft } from '@/lib/apps/website-builder-draft-commit';
import { consumeWebsiteBuilderCredits } from '@/lib/apps/website-builder-trial';
import { getWebsiteBuilderAccess } from '@/lib/apps/website-builder-access';

// Mock all necessary modules
vi.mock('@/lib/supabase/server');
vi.mock('@/lib/auth/resolve-session');
vi.mock('@/lib/supabase/admin');
vi.mock('@/lib/website-builder/chunked-site-generation');
vi.mock('@/lib/apps/website-builder-draft-commit');
vi.mock('@/lib/apps/website-builder-trial');
vi.mock('@/lib/apps/website-builder-access');

const mockCreateClient = vi.fn();
const mockGetVerifiedUser = vi.fn();
const mockRequireAdminClient = vi.fn();
const mockGenerateSiteChunked = vi.fn();
const mockCommitWebsiteDraft = vi.fn();
const mockConsumeWebsiteBuilderCredits = vi.fn();
const mockGetWebsiteBuilderAccess = vi.fn();

beforeEach(() => {
  vi.resetAllMocks();
  
  // Setup mocks
  vi.mocked(createClient).mockImplementation(mockCreateClient);
  vi.mocked(getVerifiedUser).mockImplementation(mockGetVerifiedUser);
  vi.mocked(requireAdminClient).mockImplementation(mockRequireAdminClient);
  vi.mocked(generateSiteChunked).mockImplementation(mockGenerateSiteChunked);
  vi.mocked(commitWebsiteDraft).mockImplementation(mockCommitWebsiteDraft);
  vi.mocked(consumeWebsiteBuilderCredits).mockImplementation(mockConsumeWebsiteBuilderCredits);
  vi.mocked(getWebsiteBuilderAccess).mockImplementation(mockGetWebsiteBuilderAccess);
});

afterEach(() => {
  vi.clearAllMocks();
});

describe('Website Builder Generation Completion', () => {
  it('should complete website generation and return successful response', async () => {
    // Arrange
    const mockRequest = new NextRequest('https://example.com/api/apps/website-builder/ai-generate', {
      method: 'POST',
      body: JSON.stringify({
        answers: {
          businessName: 'Test Business',
          industry: 'Technology',
          siteOwnerType: 'business',
        },
        designDirection: 'modern',
      }),
    });

    // Mock responses
    mockGetVerifiedUser.mockResolvedValue({
      status: 'verified',
      user: { id: 'test-user-id', email: 'test@example.com' },
    });

    mockRequireAdminClient.mockResolvedValue({
      from: vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            order: vi.fn().mockReturnValue({ data: [], error: null }),
          }),
        }),
      }),
    });

    mockGetWebsiteBuilderAccess.mockResolvedValue({
      allowed: true,
      plan: 'professional',
      reason: null,
      upgradeUrl: null,
    });

    mockGenerateSiteChunked.mockResolvedValue({
      generated: {
        siteName: 'Test Site',
        pages: [],
        footer: {},
        hero: {},
      },
    });

    mockCommitWebsiteDraft.mockResolvedValue({
      success: true,
      siteId: 'generated-site-id',
    });

    mockConsumeWebsiteBuilderCredits.mockResolvedValue({
      success: true,
    });

    // Act
    const response = await _POST(mockRequest, new AbortController().signal);
    const responseBody = await response.json();

    // Assert
    expect(response.status).toBe(200);
    expect(responseBody).toHaveProperty('siteId');
    expect(responseBody).toHaveProperty('status', 'completed');
  });
});