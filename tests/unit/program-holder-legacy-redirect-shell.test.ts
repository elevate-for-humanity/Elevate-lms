import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const source = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');

describe('program-holder legacy redirect layout', () => {
  it('resolves the holder login alias to the protected dashboard before sign-in', () => {
    expect(source('apps/lms/next.config.mjs')).toContain(
      "source: '/program-holder/login', destination: '/program-holder/dashboard'",
    );
  });

  it('retains authorization in the parent layout', () => {
    const parent = source('apps/lms/app/program-holder/layout.tsx');
    expect(parent).toContain('requireProgramHolder({ allowPendingApproval: true })');
  });

  it('does not mount a second dashboard frame before redirecting', () => {
    const legacy = source('apps/lms/app/program-holder/portal/layout.tsx');
    expect(legacy).toContain('return children');
    expect(legacy).not.toContain("from '@/components/program-holder/ProgramHolderSectionLayout'");
    expect(legacy).not.toContain("from '@/components/platform/PlatformShell'");
  });

  it.each([
    ['page/page.tsx', '/program-holder/dashboard'],
    ['students/page.tsx', '/program-holder/students'],
    ['reports/page.tsx', '/program-holder/reports'],
  ])('preserves the legacy %s redirect to %s', (relativePath, destination) => {
    const page = source('apps/lms/app/program-holder/portal/' + relativePath);
    expect(page).toContain('redirect(');
    expect(page).toContain(destination);
  });

  it.each(['students', 'reports'])('keeps the canonical %s dashboard frame', (section) => {
    const canonical = source('apps/lms/app/program-holder/' + section + '/layout.tsx');
    expect(canonical).toContain('ProgramHolderSectionLayout');
  });
});

describe('program-holder PARIS onboarding banner', () => {
  const layout = source('apps/lms/app/program-holder/layout.tsx');

  it('reads the same acknowledgement truth as Compliance before showing the banner', () => {
    expect(layout).toContain("from('program_holder_acknowledgements')");
    expect(layout).toContain(".eq('document_type', onboardingMedia.version)");
    expect(layout).toContain('parisOnboardingOutstanding &&');
    expect(layout).toContain('Start here: PARIS onboarding, forms and signatures');
  });

  it('tolerates duplicate acknowledgement rows instead of presenting recorded onboarding as outstanding', () => {
    // Compliance treats any matching row as recorded; a bare maybeSingle()
    // errors on duplicates and would resurrect the banner for a holder who
    // has completed PARIS. The lookup must bound the result first.
    expect(layout).toContain('.limit(1)');
  });
});
