// Document upload/list on the marketing host (shell audit M1, 2026-12-12).
// Admin owns the canonical engine; same adapter pattern as the LMS app.
import { proxyCanonicalRoute } from '@/lib/api/canonical-route-proxy';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export function GET(request: Request) {
  return proxyCanonicalRoute(request, 'admin', '/api/documents/upload');
}

export function POST(request: Request) {
  return proxyCanonicalRoute(request, 'admin', '/api/documents/upload');
}
