import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { PublicTenantComposableSite } from '@/components/tenant/PublicTenantComposableSite';
import { TenantPreviewProvider } from '@/components/tenant/TenantPreviewContext';
import { buildDefaultSiteConfig } from '@/lib/tenant/default-site-config';
import { ensureComposableSiteConfig } from '@/lib/tenant/site-composition';

vi.mock('@/components/voice/useNaturalVoice', () => ({
  useNaturalVoice: () => ({ isPlaying: false, isLoading: false, play: vi.fn(), stop: vi.fn() }),
}));
afterEach(cleanup);

function site(placement?: unknown, narration = 'Customer approved introduction', recording = true) {
  const config = buildDefaultSiteConfig({ organizationName: 'Subscriber studio' });
  config.pages = [{ id: 'home', slug: '/', title: 'Home', sections: [{
    id: 'hero', type: 'hero', settings: { introductionPlacement: placement },
    content: { title: 'Customer headline', image: '/owner.webp', narration,
      introductionTitle: 'A note from our studio',
      ...(recording ? { audioUrl: '/audio/studio/intro.mp3', musicUrl: '/audio/studio/music.mp3' } : {}),
    },
  }] }];
  return { id: 'subscriber', subdomain: 'studio', siteName: 'Subscriber studio', organizationId: null, config };
}

describe('shared introduction placement', () => {
  it('round trips a customer-authored band above the hero without duplicating media or changing content', () => {
    const original = site('before-hero');
    const snapshot = JSON.stringify(original);
    const saved = { ...original, config: ensureComposableSiteConfig(JSON.parse(JSON.stringify(original.config))) };
    const { container } = render(<PublicTenantComposableSite site={saved} />);
    const band = screen.getByRole('region', { name: 'A note from our studio' });
    const hero = container.querySelector('.tenant-hero')!;
    expect(band.nextElementSibling).toBe(hero);
    expect(band.compareDocumentPosition(hero) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(band).getByRole('group', { name: 'Introduction audio controls' })).toBeTruthy();
    expect(within(band).getByText('Customer approved introduction')).toBeTruthy();
    expect(band.querySelectorAll('audio')).toHaveLength(2);
    expect(band.querySelector('audio')).toHaveAttribute('src', '/audio/studio/intro.mp3');
    expect(hero.querySelector('.tenant-introduction')).toBeNull();
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(JSON.stringify(original)).toBe(snapshot);
  });

  it.each([undefined, 'in-hero', 'unsupported'])('keeps existing inline placement for %s', placement => {
    const { container } = render(<PublicTenantComposableSite site={site(placement)} />);
    expect(container.querySelector('.tenant-introduction-band')).toBeNull();
    expect(container.querySelectorAll('.tenant-hero .tenant-introduction')).toHaveLength(1);
    expect(screen.getAllByRole('group', { name: 'Introduction audio controls' })).toHaveLength(1);
  });

  it.each(['', '   '])('does not invent an introduction when only a recording URL or heading exists (%j)', narration => {
    const { container } = render(<PublicTenantComposableSite site={site('before-hero', narration)} />);
    expect(container.querySelector('.tenant-introduction-band')).toBeNull();
    expect(container.querySelector('audio')).toBeNull();
    expect(screen.getByRole('heading', { name: 'Customer headline' })).toBeTruthy();
  });

  it('retains the natural-voice path for customers without supplied recordings', () => {
    render(<PublicTenantComposableSite site={site('before-hero', 'Spoken customer introduction', false)} />);
    const band = screen.getByRole('region', { name: 'A note from our studio' });
    expect(within(band).getByRole('button', { name: 'Listen to the introduction' })).toBeEnabled();
    expect(within(band).getByText('Spoken customer introduction')).toBeTruthy();
    expect(band.querySelector('audio')).toBeNull();
  });

  it('keeps saved-version review media inert in the separate band', () => {
    render(<TenantPreviewProvider websiteId="subscriber" readOnly><PublicTenantComposableSite site={site('before-hero')} /></TenantPreviewProvider>);
    const band = screen.getByRole('region', { name: 'A note from our studio' });
    for (const button of within(band).getAllByRole('button')) expect(button).toBeDisabled();
    for (const audio of band.querySelectorAll('audio')) expect(audio).not.toHaveAttribute('src');
    expect(within(band).getByText('Customer approved introduction')).toBeTruthy();
  });
});

describe("Paul's sponsored public scroll guide", () => {
  function paul() {
    const base = { ...site(undefined, 'Paul approved opening', false), subdomain:'paul' };
    base.config.pages![0].sections.push(
      { id:'detail', type:'rich_text', content:{title:'Learn from Paul',text:'Explore your next opportunity.'} },
      { id:'services_programs', type:'services', content:{title:'Training',text:'Old funding text',items:[
        {title:'Bookkeeping & QuickBooks',href:'/recruiting',description:'Old funding label'},
        {title:'CDL Training',href:'/recruiting'},
        {title:'Business Management',href:'/recruiting'},
        {title:'Business Start-Up',href:'/recruiting'},
        {title:'Certified Nursing Assistant (CNA)',href:'/recruiting'},
      ]}},
      {id:'choice',type:'cta',settings:{layout:'choices'},content:{title:'Choose your path',items:[{label:'Prospective students',description:'Start training',buttonText:'Apply for Training',href:'/recruiting'}]}},
    );
    return base;
  }
  it('marks real visible sections for the existing page narrator, preserves markup, and directs training to Elevate with no CNA', () => {
    const original = paul();
    const snapshot = JSON.stringify(original);
    const {container}=render(<PublicTenantComposableSite site={original} />);
    expect(container.querySelector('.tenant-hero')).toHaveAttribute('data-narration','Paul approved opening');
    expect(container.querySelector('[data-section-id="detail"]')).toHaveAttribute('data-narration','Learn from Paul. Explore your next opportunity.');
    expect(container.querySelector('[data-section-id="services_programs"]')).toHaveAttribute('data-scroll-narration');
    expect(container.querySelector('.tenant-choice-section')).toHaveAttribute('data-scroll-narration');
    expect(screen.getByText('Optional introduction transcript')).toBeTruthy();
    expect(screen.getByText('Sponsored by Elevate for Humanity')).toBeTruthy();
    expect(screen.getByAltText('Elevate for Humanity logo')).toHaveAttribute('src','https://www.elevateforhumanity.org/images/logo.png');
    const section=container.querySelector('[data-section-id="services_programs"]')!;
    expect(within(section as HTMLElement).queryByText(/Certified Nursing Assistant/)).toBeNull();
    expect(within(section as HTMLElement).getAllByText('Business & Entrepreneurship')).toHaveLength(1);
    const hrefs=[...section.querySelectorAll('a')].map(a=>a.getAttribute('href'));
    expect(hrefs).toContain('https://www.elevateforhumanity.org/programs/bookkeeping');
    expect(hrefs).toContain('https://www.elevateforhumanity.org/programs/cdl-training');
    expect(hrefs).toContain('https://www.elevateforhumanity.org/programs/business-administration');
    expect(hrefs).not.toContain('/recruiting');
    const featured=screen.getByRole('region',{name:'Start your training with Elevate for Humanity'});
    const book=within(featured).getByText('Bookkeeping & QuickBooks').closest('article')!;
    expect(within(book).queryByText('Start application')).toBeNull();
    expect(within(featured).getAllByText('Start application')).toHaveLength(3);
    expect(screen.getAllByRole('link',{name:'Apply for Training'}).some(link=>link.getAttribute('href')==='https://www.elevateforhumanity.org/apply')).toBeTruthy();
    expect(JSON.stringify(original)).toBe(snapshot);
  });
  it('does not mark other tenants or Paul’s private drafts for automatic speech', () => {
    const {container,rerender}=render(<PublicTenantComposableSite site={site(undefined,'Different site',false)}/>);
    expect(container.querySelector('[data-scroll-narration]')).toBeNull();
    rerender(<TenantPreviewProvider websiteId="private-preview" readOnly><PublicTenantComposableSite site={paul()}/></TenantPreviewProvider>);
    expect(container.querySelector('[data-scroll-narration]')).toBeNull();
    expect(screen.queryByText('Sponsored by Elevate for Humanity')).toBeNull();
  });
});
