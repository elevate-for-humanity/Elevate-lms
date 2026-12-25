// @vitest-environment node
import { expect,it } from 'vitest';
import type {TenantSiteConfig} from '@/lib/tenant/site-types';
import {resolveBrandKit} from '@/lib/website-builder/asset-engine/brand-kit';
import {resolveSitePictures} from '@/lib/website-builder/asset-engine/picture-pipeline';

const photo='https://fixture.invalid/barber-cutting-hair.jpg';
const fixture:TenantSiteConfig={
  template:{id:'tenant-premium-v1',name:'Fixture'},
  branding:{primaryColor:'#102B3F',secondaryColor:'#7D5F2C',accentColor:'#CAA96C',logoText:'Fixture'},
  homepage:{heroTitle:'Existing title',heroSubtitle:'Existing subtitle',heroCtaText:'Contact us',features:[{title:'Existing feature',description:'Keep it'}]},
  pages:[{id:'home',slug:'/',title:'Home',sections:[{id:'hero',type:'hero',content:{title:'Welcome',imageBrief:'Barber cutting hair'}}]}],
  programs:[],navigation:[],footer:{description:'Fixture'}
};
const resolution=resolveBrandKit({businessName:'Fixture',existingConfig:fixture});
if(resolution.ok===false)throw Error('Fixture brand kit unavailable');
const deps={brandKit:resolution.kit,listOwnAssets:async()=>[{url:photo,name:'barber-cutting-hair.jpg'}],searchLicensed:async()=>[],storeLicensed:async()=>null,storeGenerated:async()=>null};
it('copies a resolved hero to sharing metadata without replacing existing required homepage copy',async()=>{
 const original=structuredClone(fixture);
 const {config,ledger}=await resolveSitePictures(fixture,deps);
 expect(config.homepage).toEqual({...original.homepage,heroImage:photo,heroImageAlt:'Barber cutting hair'});
 expect(fixture).toEqual(original);
 expect(ledger.some(row=>row.url===photo&&row.placement==='share')).toBe(true);
});
it('does not invent an incomplete homepage for a malformed legacy draft',async()=>{
 const legacy=structuredClone(fixture);
 delete (legacy as Partial<TenantSiteConfig>).homepage;
 const {config}=await resolveSitePictures(legacy,deps);
 expect(config.homepage).toBeUndefined();
});
it('retains the named brand requirement without consuming a build',()=>{
 const result=resolveBrandKit({businessName:'Unconfigured'});
 if(result.ok===false)expect(result.missing.length).toBeGreaterThan(0);
 else throw Error('Brandless request unexpectedly passed');
});
