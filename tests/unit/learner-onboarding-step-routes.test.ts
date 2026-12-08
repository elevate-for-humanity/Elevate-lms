import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Link-target contract for the learner onboarding checklist.
 *
 * Production evidence (Dec 7, 2026): the orientation and handbook steps sent
 * learners to /lms/onboarding/orientation and /lms/onboarding/handbook, and
 * both returned "404: This page could not be found" — no route existed under
 * the onboarding segment, so NO learner could complete those two steps from
 * the dashboard. The canonical experiences live at /lms/orientation and
 * /lms/handbook; every checklist target must resolve to a real page, and the
 * onboarding-segment targets must serve the genuine completion flows (the
 * orientation acknowledgement and the handbook acceptance), not stubs.
 */

const APP_ROOT = 'apps/lms/app';

const isGroup = (name: string) => name.startsWith('(') && name.endsWith(')');
const isCatchAll = (name: string) => /^\[\[?\.\.\./.test(name);

function pageFileIn(dir: string): string | null {
  for (const name of ['page.tsx', 'page.ts', 'route.ts', 'route.tsx']) {
    const candidate = join(dir, name);
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

function resolvePageFile(segments: string[], dir: string): string | null {
  if (segments.length === 0) return pageFileIn(dir);
  const [head, ...rest] = segments;
  let entries: string[] = [];
  try {
    entries = readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);
  } catch {
    return null;
  }
  for (const entry of entries) {
    if (entry === head) {
      const found = resolvePageFile(rest, join(dir, entry));
      if (found) return found;
    }
    if (isGroup(entry)) {
      const found = resolvePageFile(segments, join(dir, entry));
      if (found) return found;
    }
    if (isCatchAll(entry)) {
      const found = pageFileIn(join(dir, entry));
      if (found) return found;
    }
  }
  return null;
}

function lmsPageFile(pathname: string): string | null {
  return resolvePageFile(pathname.split('/').filter(Boolean), APP_ROOT);
}

/** Follow a one-hop page re-export/import so content assertions see the real page. */
function effectivePageSource(pathname: string): string {
  const file = lmsPageFile(pathname);
  expect(file, `route ${pathname} must exist`).not.toBeNull();
  let source = readFileSync(file!, 'utf8');
  const delegate = source.match(/from\s+['"](\.[^'"]*\/page)['"]/);
  if (delegate) {
    const base = file!.split('/').slice(0, -1).join('/');
    const target = join(base, delegate[1] + '.tsx');
    if (existsSync(target)) source = readFileSync(target, 'utf8');
  }
  return source;
}

describe('learner onboarding checklist link targets', () => {
  it('resolves every href the learner workspace checklist emits', () => {
    const workspace = readFileSync('lib/learner/workspace.ts', 'utf8');
    // Every '/lms/...' literal in the workspace builder is a checklist target
    // (the handbook href is chosen by a ternary, so match literals, not just
    // direct `href:` assignments).
    const hrefs = [...workspace.matchAll(/'(\/lms\/[a-z0-9-]+)'/g)].map((m) => m[1]);
    expect(hrefs.length).toBeGreaterThan(0);
    expect(hrefs).toContain('/lms/orientation');
    expect(hrefs).toContain('/lms/handbook');
    for (const href of new Set(hrefs)) {
      expect(lmsPageFile(href), `checklist href ${href} must resolve to a page`).not.toBeNull();
    }
  });

  it('serves a real page at the orientation step target under /lms/onboarding', () => {
    expect(lmsPageFile('/lms/onboarding/orientation')).not.toBeNull();
  });

  it('serves a real page at the handbook step target under /lms/onboarding', () => {
    expect(lmsPageFile('/lms/onboarding/handbook')).not.toBeNull();
  });

  it('the onboarding orientation page is the genuine orientation completion flow', () => {
    const source = effectivePageSource('/lms/onboarding/orientation');
    // The real flow: orientation content plus the acknowledgement whose server
    // action records profiles.orientation_completed.
    expect(source).toContain('OrientationAcknowledgement');
    expect(source).toContain('DashboardOrientation');
  });

  it('the onboarding handbook page presents the handbook and records its acceptance', () => {
    const source = effectivePageSource('/lms/onboarding/handbook');
    expect(source).toContain('Student Handbook');
    expect(source).toContain('AgreementAcceptanceButton');
    expect(source).toContain("find((item) => item.type === 'handbook')");
  });

  it('keeps the canonical orientation and handbook routes in place', () => {
    expect(lmsPageFile('/lms/orientation')).not.toBeNull();
    expect(lmsPageFile('/lms/handbook')).not.toBeNull();
    expect(effectivePageSource('/lms/orientation')).toContain('OrientationAcknowledgement');
    expect(effectivePageSource('/lms/handbook')).toContain('AgreementAcceptanceButton');
  });
});
