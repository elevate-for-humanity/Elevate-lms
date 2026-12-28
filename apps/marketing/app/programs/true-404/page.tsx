import { notFound } from 'next/navigation';

export const dynamic = 'force-dynamic';

/**
 * Rewrite target for the middleware existence gate
 * (lib/routing/existence-gate.ts), program-page family. Requests for
 * /programs/<slug> whose slug the program loader confirms does not
 * exist are rewritten here so the response carries a true 404 status:
 * this page throws notFound() synchronously, before any async work can
 * suspend the render and let the streamed shell (root Suspense,
 * programs/loading.tsx) flush a 200. The rendered body is the programs
 * segment's own not-found page.
 */
export default function ProgramTrueNotFoundPage() {
  notFound();
}
