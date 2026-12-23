import { NextRequest } from 'next/server';
import { proxyCanonicalRoute } from '@/lib/api/canonical-route-proxy';
import { withRuntime } from '@/lib/api/withRuntime';

/**
 * POST /api/subscriptions/create
 * Forwards authenticated users to the canonical platform checkout.
 * Body: { planId: 'solo' | 'business' | 'professional', interval?: 'monthly' | 'annual' }
 */
async function _POST(request: NextRequest) {
  return proxyCanonicalRoute(request, 'marketing', '/api/store/platform-checkout');
}

export const POST = withRuntime(_POST);
