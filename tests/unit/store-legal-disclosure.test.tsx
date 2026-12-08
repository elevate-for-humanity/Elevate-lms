// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import StoreFooter from '@/components/store/StoreFooter';
import TermsOfServicePage from '@/apps/marketing/app/terms-of-service/page';

vi.mock('@/lib/config/platform-config', () => ({ PLATFORM_DEFAULTS: { orgName: 'Elevate for Humanity' } }));

it('renders the same operating name in the Store footer and Terms of Service', () => {
  const disclosure =
    '2Exclusive LLC-S d/b/a Elevate for Humanity, in partnership with Selfish Inc. d/b/a Rise Forward Foundation';
  for (const page of [<StoreFooter />, <TermsOfServicePage />]) {
    const html = renderToStaticMarkup(page);
    expect(html).toContain(disclosure);
    expect(html).not.toContain('d/b/a Elevate for Humanity LLC');
  }
});
