/**
 * Classify a tenant-site event referrer into a plain-language traffic
 * source for owner-facing analytics. The tracker stores the raw referrer;
 * owners see where visitors came from, not raw URLs.
 */
export interface ReferrerSource {
  label: string;
  count: number;
}

const SEARCH_AND_SOCIAL: Array<{ match: string; label: string }> = [
  { match: 'google.', label: 'Google search' },
  { match: 'bing.com', label: 'Bing search' },
  { match: 'duckduckgo.com', label: 'DuckDuckGo search' },
  { match: 'yahoo.com', label: 'Yahoo search' },
  { match: 'facebook.com', label: 'Facebook' },
  { match: 'instagram.com', label: 'Instagram' },
  { match: 'linkedin.com', label: 'LinkedIn' },
  { match: 't.co', label: 'X (Twitter)' },
  { match: 'twitter.com', label: 'X (Twitter)' },
  { match: 'youtube.com', label: 'YouTube' },
  { match: 'tiktok.com', label: 'TikTok' },
];

export function classifyReferrer(referrer: string | null | undefined, internalHosts: string[] = []): string {
  const raw = (referrer || '').trim();
  if (!raw) return 'Direct (typed in, bookmark, or app)';
  let host = raw.toLowerCase();
  try {
    host = new URL(raw).hostname.toLowerCase();
  } catch {
    host = raw.toLowerCase().replace(/^https?:\/\//, '').split('/')[0];
  }
  if (!host) return 'Direct (typed in, bookmark, or app)';
  if (internalHosts.some((h) => host === h || host.endsWith(`.${h}`))) {
    return 'Inside the site (page to page)';
  }
  for (const entry of SEARCH_AND_SOCIAL) {
    if (host.includes(entry.match)) return entry.label;
  }
  return host;
}

export function summarizeReferrerSources(
  referrers: Array<string | null | undefined>,
  internalHosts: string[] = [],
): ReferrerSource[] {
  const counts = new Map<string, number>();
  for (const referrer of referrers) {
    const label = classifyReferrer(referrer, internalHosts);
    counts.set(label, (counts.get(label) || 0) + 1);
  }
  return [...counts.entries()]
    .map(([label, count]) => ({ label, count }))
    .sort((a, b) => b.count - a.count);
}
