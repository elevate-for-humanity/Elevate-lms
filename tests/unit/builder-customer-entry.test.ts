import { describe, expect, it } from 'vitest';
import { builderCustomerEntry, websiteBuilderSignupHref } from '@/lib/auth/builder-customer-entry';

describe('builder customer routing', () => {
  it('returns website editing and verification to Marketing, preserving the requested site', () => {
    expect(builderCustomerEntry('/apps/website-builder/edit/site-one?view=preview')).toEqual({
      name: 'Website Builder', destination: 'https://www.elevateforhumanity.org/apps/website-builder/edit/site-one?view=preview',
    });
    const signup = new URL(websiteBuilderSignupHref());
    expect(signup.pathname).toBe('/signup');
    expect(signup.searchParams.get('redirect')).toBe('https://www.elevateforhumanity.org/apps/website-builder');
  });
  it('keeps Course Builder customers on its public product without granting Admin authoring access', () => {
    expect(builderCustomerEntry('/apps/course-builder')?.destination).toBe('https://www.elevateforhumanity.org/apps/course-builder');
    expect(builderCustomerEntry('/store/course-builder')?.destination).toBe('https://store.elevateforhumanity.org/store/course-builder');
    expect(builderCustomerEntry('/studio/courses')).toBeNull();
    expect(builderCustomerEntry('https://admin.elevateforhumanity.org/studio/courses')).toBeNull();
  });
  it.each(['https://evil.test/apps/website-builder', '//evil.test/store', '/apps/website-builder-evil', 'https://www.elevateforhumanity.org@evil.test/store', 'https://person@www.elevateforhumanity.org/apps/website-builder'])('does not classify an unsafe or lookalike destination: %s', destination => {
    expect(builderCustomerEntry(destination)).toBeNull();
  });
});
