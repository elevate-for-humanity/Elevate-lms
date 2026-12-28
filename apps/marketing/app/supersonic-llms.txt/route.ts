import { SUPERSONIC_LLMS_TXT } from '@/lib/tax-software/supersonic-discovery';

/**
 * Serves Supersonic Fast Cash's own llms.txt. Reached only through the
 * middleware rewrite that maps /llms.txt -> /supersonic-llms.txt on the
 * supersonicfastcash.org hosts; every other host keeps the platform's
 * public/llms.txt untouched.
 */
export async function GET() {
  return new Response(SUPERSONIC_LLMS_TXT, {
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'public, max-age=3600',
    },
  });
}
