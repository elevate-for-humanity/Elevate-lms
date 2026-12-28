import { notFound } from 'next/navigation';

export const dynamic = 'force-dynamic';

/**
 * Rewrite target for the middleware existence gate
 * (lib/routing/existence-gate.ts). Requests for tenant sites and tenant
 * pages that do not exist are rewritten here so the response carries a
 * true 404 status: this page throws notFound() synchronously, before
 * any async work can suspend the render and let the streamed shell
 * flush a 200 (the soft-404 the renderers produced when they learned
 * of the miss only after their database load). The rendered body is
 * the app's own not-found page.
 */
export default function TrueNotFoundPage() {
  notFound();
}
