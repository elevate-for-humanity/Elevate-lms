import { NextResponse } from 'next/server';
import { loadPayPalConfig, verifyPayPalConnection } from '@/lib/integrations/paypal-client';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const revalidate = 0;

/**
 * PayPal store readiness, mirroring /api/health/quickbooks. Verifies the
 * configured REST credentials against PayPal (OAuth only — no charge, no
 * order created) and reports whether webhook verification is configured.
 */
export async function GET() {
  try {
    const config = await loadPayPalConfig();
    const configured = Boolean(config.clientId && config.clientSecret);
    const webhookConfigured = Boolean(config.billingWebhookId);
    if (!configured) {
      return NextResponse.json(
        {
          service: 'paypal', ready: false, configured: false, connected: false,
          environment: config.environment, webhookConfigured,
          reason: 'credentials_missing',
        },
        { status: 503, headers: { 'Cache-Control': 'no-store' } },
      );
    }
    await verifyPayPalConnection();
    return NextResponse.json(
      {
        service: 'paypal', ready: true, configured: true, connected: true,
        environment: config.environment, webhookConfigured,
      },
      { status: 200, headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (error) {
    console.warn('[paypal-health]', { error: error instanceof Error ? error.message : 'unknown' });
    return NextResponse.json(
      { service: 'paypal', ready: false, configured: true, connected: false, reason: 'connection_failed' },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}
