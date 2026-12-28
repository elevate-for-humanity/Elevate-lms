// While a meeting is connected, keep ordinary portal navigation in a different tab.
export function shouldOpenMeetingNavigation({ currentUrl, href, target, download, modified, defaultPrevented }) {
  if (modified || defaultPrevented || download || (target && target !== '_self') || !href || href.startsWith('#')) return false;
  try {
    const current = new URL(currentUrl);
    const next = new URL(href, current);
    if (next.origin !== current.origin || !['http:', 'https:'].includes(next.protocol)) return false;
    if (/\/(?:login|logout|sign-out|signout|auth)(?:\/|$)/i.test(next.pathname)) return false;
    return current.pathname !== next.pathname || current.search !== next.search;
  } catch { return false; }
}
