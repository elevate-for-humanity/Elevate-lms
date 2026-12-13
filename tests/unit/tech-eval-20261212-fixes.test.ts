import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(path, 'utf8');

describe('2026-12-12 technical evaluation fixes', () => {
  it('contact form redirects to the public origin and only subscribes with consent', () => {
    const route = read('apps/marketing/app/api/contact/route.ts');
    // The Dec-12 route-local publicRedirectOrigin helper was consolidated
    // into the shared F-13 origin resolver (lib/routing/public-origin.ts);
    // the contract is unchanged: redirects are built from the validated
    // public origin — which reads x-forwarded-host only when it is the
    // canonical domain or a subdomain — never from the request's own URL.
    expect(route).toContain('getPublicOrigin(req');
    const originHelper = read('lib/routing/public-origin.ts');
    expect(originHelper).toContain('x-forwarded-host');
    expect(route).not.toContain('new URL(getContactFormReturnPath(status, submittedProgram), req.url)');
    expect(route).toContain('subscribed: marketingConsent');
    expect(route).toContain("from('contact_submissions')");
    expect(route).toContain("from('staff_notifications')");
    const page = read('apps/marketing/app/contact/page.tsx');
    expect(page).toContain('name="marketingConsent"');
  });

  it('public programs API returns a public projection, not internal fields', () => {
    const route = read('apps/marketing/app/api/programs/route.ts');
    expect(route).not.toContain('select(' + "'*'");
    for (const internal of ['lms_config', 'tenant_id', 'store_config', 'internal_provider_ref', 'review_notes']) {
      expect(route).not.toContain(internal);
    }
  });

  it('LMS course list reads the view with a client that has access, published only', () => {
    const db = read('lib/db/courses.ts');
    const list = db.slice(db.indexOf('export async function listCourses'));
    expect(list).toContain('requireAdminClient');
    expect(list).toContain(".eq('status', 'published')");
    expect(list).not.toContain("select('*')");
  });

  it('host-shop provisioning creates the owner before any Auth scan and can resume', () => {
    const provision = read('lib/partners/provision-host-shop-application.ts');
    expect(provision.indexOf('auth.admin.createUser')).toBeLessThan(provision.indexOf('auth.admin.listUsers'));
    expect(provision).toContain('HOST_SHOP_OWNER_IDENTITY_NOT_CREATED');
    const draft = read('apps/marketing/app/api/host-shop/draft/route.ts');
    expect(draft).toContain('resumableApplicationId');
    expect(draft).toContain('partnerHasOwner');
  });

  it('public pages publish the main phone and tax address, not the removed line', () => {
    for (const path of [
      'apps/marketing/app/tax-software/_components/TaxSiteShell.tsx',
      'apps/marketing/app/tax-software/about/page.tsx',
      'apps/marketing/app/tax-software/contact/page.tsx',
      'lib/tax-software/search-metadata.ts',
    ]) {
      expect(read(path)).not.toContain('240-1404');
    }
    expect(read('apps/marketing/app/tax-software/about/page.tsx')).toContain(
      '120 East Market St, Suite 930',
    );
  });

  it('tax and banking pages are honest about filing and refund tracking', () => {
    const banking = read('apps/marketing/app/banking/direct-deposit/page.tsx');
    expect(banking).not.toContain('real-time');
    expect(banking).not.toContain('100% Secure');
    expect(banking).not.toContain('FDIC insured');
    expect(banking).toContain('https://www.irs.gov/refunds');
    const tax = read('apps/marketing/app/tax-software/page.tsx');
    expect(tax).toContain('Electronic IRS submission is not');
    expect(tax).toContain('https://www.irs.gov/refunds');
    expect(tax).toContain('print, sign and mail');
  });

  it('store catalog dedupes merged listings', () => {
    const apps = read('apps/marketing/app/store/apps/page.tsx');
    expect(apps).toContain('seenNames');
    expect(apps).toContain('seenIds');
  });
});
