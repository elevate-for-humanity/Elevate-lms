/**
 * Centralized required-secret groups for withRuntime().
 *
 * Use these instead of inline string arrays so secret names are
 * defined once and can be audited in one place.
 *
 * Usage:
 *   export const POST = withRuntime(
 *     { secrets: ENV.CRON, rateLimit: 'payment' },
 *     async (req, ctx) => { const key = ctx.env.CRON_SECRET; ... }
 *   );
 */

export const ENV = {
  CALENDLY: ['CALENDLY_WEBHOOK_SECRET'] as const,
  CRON: ['CRON_SECRET'] as const,
  SENDGRID: ['SENDGRID_API_KEY'] as const,
} satisfies Record<string, readonly string[]>;
