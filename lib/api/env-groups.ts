/**
 * Centralized required-secret groups for withRuntime().
 *
 * Use these instead of inline string arrays so secret names are
 * defined once and can be audited in one place.
 *
 * Usage:
 *   export const POST = withRuntime(
 *     { secrets: ENV.QUICKBOOKS, rateLimit: 'payment' },
 *     async (req, ctx) => { const key = ctx.env.QB_CLIENT_SECRET; ... }
 *   );
 *
 * Billing providers are QuickBooks + PayPal only. Stripe was retired and
 * erased Dec 24, 2026 (owner order) — do not re-add a Stripe group here;
 * a group definition is wiring, and retired providers must not read as wiring.
 */

export const ENV = {
  QUICKBOOKS: ['QB_CLIENT_ID', 'QB_CLIENT_SECRET'] as const,
  PAYPAL: ['PAYPAL_CLIENT_ID', 'PAYPAL_CLIENT_SECRET'] as const,
  CALENDLY: ['CALENDLY_WEBHOOK_SECRET'] as const,
  CRON: ['CRON_SECRET'] as const,
  SENDGRID: ['SENDGRID_API_KEY'] as const,
} satisfies Record<string, readonly string[]>;
