import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
vi.mock('@/lib/supabase/admin', () => ({ requireAdminClient: vi.fn() }));
import ContactPage from '@/apps/marketing/app/contact/page';
import { siteConfig } from '@/lib/config/site';
import { SiteFooter } from '@/components/site-footer';

// Owner-directed temporary public contact in e3a438b5, while PBX is repaired.
// Keep independent literals so an accidental config change cannot pass.
const display = '(317) 314-3757';
const e164 = '+13173143757';
const href = 'tel:+13173143757';

function telephoneLinks(markup: string) {
  return Array.from(markup.matchAll(/<a\b[^>]*href="(tel:[^"]+)"[^>]*>([\s\S]*?)<\/a>/g),
    ([, target, body]) => ({ target, body }));
}

describe('public phone contacts', () => {
  it('publishes one main phone in the actual marketing footer during the temporary shared-number policy', () => {
    const footer = renderToStaticMarkup(<SiteFooter />);
    const links = telephoneLinks(footer);
    expect(links).toHaveLength(1);
    expect(links[0].target).toBe(href);
    expect(links[0].body).toContain('Main Phone: ' + display);
    expect(footer).not.toContain('Technical Support:');
    expect(footer).not.toContain('tel:+14632401404');
  });

  it('routes both named contact functions and the call CTA to the temporary public number', async () => {
    const markup = renderToStaticMarkup(await ContactPage({}));
    const links = telephoneLinks(markup);
    expect(links).toHaveLength(3);
    expect(links.map(link => link.target)).toEqual([href, href, href]);
    expect(links.filter(link => link.body.includes('Call our team'))).toHaveLength(1);
    for (const label of ['Main Phone — Programs and Admissions', 'Technical Support — Login and Website Help']) {
      const matching = links.filter(link => link.body.includes(label));
      expect(matching).toHaveLength(1);
      expect(matching[0].body).toContain(display);
    }
    expect(siteConfig.phone).toEqual({ display, href, e164 });
    expect(siteConfig.technicalSupport).toEqual({ display, href, e164 });
    expect(markup).not.toContain('tel:+14632401404');
    expect(markup).not.toContain('3140199');
    expect(markup).not.toContain('3177607908');
  });
});
