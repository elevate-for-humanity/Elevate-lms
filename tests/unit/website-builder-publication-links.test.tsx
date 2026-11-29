import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { withWebsitePublicationLinks } from '@/lib/website-builder/publication-links';
import { WebsiteBuilderApp } from '@/apps/marketing/app/apps/website-builder/WebsiteBuilderApp';
import { tenantPublicSiteUrl } from '@/lib/tenant/public-site-url';

vi.mock('@/components/website-builder/PromptWebsiteCreator', () => ({ PromptWebsiteCreator: () => null }));
vi.mock('@/components/store/ParisWebsiteInterview', () => ({ ParisWebsiteInterview: () => null }));
vi.mock('next/image', () => ({ default: () => null }));
afterEach(cleanup);

function database(rows: Array<{ website_id: string; subdomain: string }>, error: unknown = null) {
  const scope = vi.fn(async () => ({ data: rows, error }));
  const select = vi.fn(() => ({ in: scope }));
  const from = vi.fn(() => ({ select }));
  return { db: { from } as any, from, select, scope };
}

const renamed = { id: 'acme', site_name: 'Acme', subdomain: 'acme-training', is_published: true };
const props = { user: { id: 'owner' }, subscription: { status: 'active' }, trialDaysRemaining: 0, trialCreditBalance: null };

describe('published Website Builder identity across reload and lists', () => {
  it('lists the durable public slug separately from a renamed draft without exposing other sites', async () => {
    const { db, from, select, scope } = database([{ website_id: 'acme', subdomain: 'acme' }]);
    const websites = await withWebsitePublicationLinks(db, [renamed]);
    expect(from).toHaveBeenCalledWith('website_publications');
    expect(select).toHaveBeenCalledWith('website_id,subdomain');
    expect(scope).toHaveBeenCalledWith('website_id', ['acme']);
    expect(websites[0]).toMatchObject({ subdomain: 'acme-training', publishedSubdomain: 'acme', publicUrl: '/sites/acme' });
    render(<WebsiteBuilderApp {...props} websites={websites} />);
    expect(screen.getByRole('link', { name: 'Preview on Elevate' })).toHaveAttribute('href', '/sites/acme');
    expect(screen.getByRole('link', { name: 'Custom subdomain' })).toHaveAttribute('href', tenantPublicSiteUrl('acme'));
  });

  it('clears list links after unpublishing even if an old snapshot or draft slug remains', async () => {
    const { db, from } = database([{ website_id: 'acme', subdomain: 'acme' }]);
    const websites = await withWebsitePublicationLinks(db, [{ ...renamed, is_published: false }]);
    expect(from).not.toHaveBeenCalled();
    expect(websites[0]).toMatchObject({ subdomain: 'acme-training', publicUrl: null, publishedSubdomain: null });
    render(<WebsiteBuilderApp {...props} websites={websites} />);
    expect(screen.queryByRole('link', { name: 'Preview on Elevate' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Custom subdomain' })).toBeNull();
  });

  it('never fabricates a draft-based public address when its publication is missing', async () => {
    const { db } = database([]);
    expect((await withWebsitePublicationLinks(db, [renamed]))[0]).toMatchObject({ publicUrl: null, publishedSubdomain: null });
  });

  it('reports publication read failure rather than silently linking to the draft', async () => {
    const { db } = database([], { message: 'unavailable' });
    await expect(withWebsitePublicationLinks(db, [renamed])).rejects.toThrow('Published website addresses could not be loaded.');
  });
});
