'use client';

import { useEffect, useState } from 'react';

/**
 * The finished-page preview's customer-invisible backup path
 * (owner order, Dec 28, 2026, 10:25 PM ET: "If the preview is out
 * we need to have a backup plan so the customer never sees that
 * we have an issue").
 *
 * The primary preview route lives on the marketing service; the
 * identical route also serves from the LMS service (an independent
 * Cloud Run service) at the same path. This hook probes the
 * primary once per preview URL — a real fetch of the run's own
 * preview, which also warms the route — and resolves to the
 * backup URL when the primary does not answer healthily (network
 * failure, timeout, or an error status), and to the primary when
 * it does. The swap is automatic, the delivered page is the same
 * staged site either way, and nothing about the customer's view
 * changes: no error page, no banner, no visible seam. Engagement
 * of the backup is logged on our side only, by the backup route
 * itself (run event invicta.preview.fallback_served).
 */
export const INVICTA_PREVIEW_BACKUP_ORIGIN = 'https://app.elevateforhumanity.org';

export function invictaPreviewBackupUrl(previewUrl: string): string {
  return previewUrl.startsWith('/') ? INVICTA_PREVIEW_BACKUP_ORIGIN + previewUrl : previewUrl;
}

const PREVIEW_PROBE_TIMEOUT_MS = 8_000;

export function useResolvedPreviewUrl(previewUrl: string | null): string | null {
  const [resolved, setResolved] = useState<string | null>(null);
  useEffect(() => {
    setResolved(null);
    if (!previewUrl) return;
    let cancelled = false;
    const fallback = invictaPreviewBackupUrl(previewUrl);
    // A non-relative URL has no same-path backup; serve as given.
    if (fallback === previewUrl) { setResolved(previewUrl); return; }
    (async () => {
      try {
        const response = await fetch(previewUrl, {
          credentials: 'same-origin',
          cache: 'no-store',
          signal: AbortSignal.timeout(PREVIEW_PROBE_TIMEOUT_MS),
        });
        // Drain the body so the connection completes cleanly; the
        // bytes themselves are the frame's to fetch.
        await response.body?.cancel().catch(() => undefined);
        if (!cancelled) setResolved(response.ok ? previewUrl : fallback);
      } catch {
        if (!cancelled) setResolved(fallback);
      }
    })();
    return () => { cancelled = true; };
  }, [previewUrl]);
  return resolved;
}
