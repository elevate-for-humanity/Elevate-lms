// @vitest-environment node
import { Script } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { isTenantSiteHost, TENANT_HOST_CLASS, tenantHostBootstrap } from '@/lib/tenant/tenant-host';

function simulate(hostname: string) {
  const classes: string[] = [];
  const styles: Array<{id?: string;textContent?: string}>=[];
  const document={
    documentElement:{classList:{add:(name:string)=>classes.push(name)}},
    createElement:(name:string)=>{expect(name).toBe('style');return {};},
    head:{appendChild:(style:{id?:string;textContent?:string})=>styles.push(style)},
  };
  // Compile AND execute the exact server-rendered code string, not the TS
  // source alone. Escaped quote mistakes previously yielded a browser
  // SyntaxError on every marketing page despite successful typechecks.
  const script=new Script(tenantHostBootstrap);
  script.runInNewContext({location:{hostname},document});
  return {classes,styles};
}
describe('marketing tenant-host bootstrap',()=>{
  it('uses single-quoted emitted JavaScript so the HTML serializer cannot add escaped double quotes',()=>{
    expect(tenantHostBootstrap).not.toContain('"');
    expect(()=>new Script(tenantHostBootstrap)).not.toThrow();
  });
  it.each([
    'www.elevateforhumanity.org','elevateforhumanity.org','app.elevateforhumanity.org',
    'admin.elevateforhumanity.org','store.elevateforhumanity.org','testing.elevateforhumanity.org',
    'supersonicfastcash.org','www.supersonicfastcash.org','localhost','127.0.0.1',
    'preview.run.app','example.northflank.app','cdn.elevateforhumanity.org',
  ])('does not hide first-party chrome for %s',host=>{
    expect(isTenantSiteHost(host)).toBe(false);
    expect(simulate(host)).toEqual({classes:[],styles:[]});
  });
  it.each(['customer.elevateforhumanity.org','customer.app.elevateforhumanity.org','customer.example.org'])('hides platform chrome only for tenant host %s',host=>{
    expect(isTenantSiteHost(host)).toBe(true);
    expect(simulate(host)).toEqual({classes:[TENANT_HOST_CLASS],styles:[{id:'efh-tenant-host-style',textContent:'.platform-chrome{display:none!important}'}]});
  });
});
