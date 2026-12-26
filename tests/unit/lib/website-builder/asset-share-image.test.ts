import { describe, expect, it } from 'vitest';
import type { TenantSiteConfig } from '@/lib/tenant/site-types';
import { resolveSitePictures, type PicturePipelineDeps } from '@/lib/website-builder/asset-engine/picture-pipeline';
import { resolveBrandKit } from '@/lib/website-builder/asset-engine/brand-kit';

const homepage = { heroTitle: 'Our workshop', heroSubtitle: 'Learn the craft', heroCtaText: 'Visit', heroCtaHref: '/contact', features: [{ title: 'Training', description: 'Learn' }] };
const suppliedPhoto = 'https://example.test/website-assets/workshop/hero.jpg';
function config(): TenantSiteConfig {
  return { template: { id: 'tenant-premium-v1', name: 'Executive', fonts: { heading: 'Georgia', body: 'Inter' } }, branding: { primaryColor: '#102B3F', secondaryColor: '#7D5F2C', accentColor: '#CAA96C', backgroundColor: '#FBF8F1', textColor: '#162C3B', logoText: 'Workshop' }, homepage: structuredClone(homepage), programs: [], navigation: [{label:'Home',href:'/'}], footer:{description:'Workshop'}, pages: [{id:'home',slug:'/',title:'Home',sections:[{id:'hero',type:'hero',content:{title:'Workshop',image:suppliedPhoto,imageAlt:'Workshop tools'}}]}] };
}
function deps(c: TenantSiteConfig): PicturePipelineDeps {
  const kit = resolveBrandKit({ businessName:'Workshop', existingConfig:c });
  if (!kit.ok) throw new Error('fixture requires a brand');
  return {brandKit:kit.kit,listOwnAssets:async()=>[],searchLicensed:async()=>[],storeLicensed:async()=>{throw new Error('unexpected acquisition')},storeGenerated:async()=>{throw new Error('unexpected generation')}};
}

describe('homepage share image compatibility', () => {
  it('adds the hero picture and alt without dropping required homepage data or modifying the input', async () => {
    const c = config();
    const {config: resolved} = await resolveSitePictures(c,deps(c));
    expect(resolved.homepage).toEqual({...homepage,heroImage:suppliedPhoto,heroImageAlt:'Workshop tools'});
    expect(c.homepage).toEqual(homepage);
  });
  it('preserves a configured share image and its alt', async () => {
    const c = config();
    c.homepage.heroImage = 'https://example.test/share.jpg';
    c.homepage.heroImageAlt = 'Existing share image';
    const {config: resolved} = await resolveSitePictures(c,deps(c));
    expect(resolved.homepage).toEqual(c.homepage);
  });
  it('does not fabricate an incomplete canonical homepage on malformed legacy input', async () => {
    const c = config();
    const d = deps(c);
    delete (c as Partial<TenantSiteConfig>).homepage;
    const {config: resolved} = await resolveSitePictures(c,d);
    expect(resolved.homepage).toBeUndefined();
    expect(resolved.pages?.[0].sections[0].content.image).toBe(suppliedPhoto);
  });
});
