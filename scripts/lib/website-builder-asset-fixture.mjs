import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';

// Route fixture compilers deliberately strip framework imports. Bind the
// actual asset-engine functions so the new production rules still execute;
// only network acquisition/storage and unused platform configuration I/O
// are substituted with isolated, deterministic test boundaries.
const read = p => readFile(new URL('../../' + p, import.meta.url), 'utf8');
const compile = (source, deps, result) => new Function('deps',
  'const {' + Object.keys(deps).join(',') + '}=deps;\n' +
  stripTypeScriptTypes(source).replace(/^import .*;\r?$/gm, '').replace(/^export \{.*\} from .*;\r?$/gm, '').replace(/^export /gm, '') +
  ';return ' + result + ';')(deps);
const dir = 'lib/website-builder/asset-engine/';
const never = () => { throw new Error('Unexpected external I/O from isolated transaction fixture'); };

const templates = compile(await read('lib/templates/designs.ts'), {}, '({TEMPLATE_DESIGNS,getTemplateById})');
const design = compile(await read('lib/website-builder/design-choices.ts'), templates, '({WEBSITE_TEMPLATES,readWebsiteDesign})');
const brand = compile(await read(dir + 'brand-kit.ts'), {...design,...templates}, '({resolveBrandKit,applyBrandKit,brandingMatchesKit,isScaffoldBranding})');
const layout = compile(await read(dir + 'layout-library.ts'), {}, '({assignLayouts,layoutOf,PAGE_TEMPLATES,SECTION_LAYOUTS})');
const library = compile(await read(dir + 'platform-library.ts'), {}, '({PLATFORM_LIBRARY,PLATFORM_BRAND_CARD})');
const graphics = compile(await read(dir + 'generated-graphics.ts'), {}, '({generateBrandGraphic})');
const pictures = compile(await read(dir + 'picture-pipeline.ts'), {...layout,...library,...graphics}, '({resolveSitePictures,briefTerms,presentsOwnPeople})');
const gate = compile(await read(dir + 'gate.ts'), {...brand,...layout}, '({assetEngineRecord,validateAssetEngineProvenance})');
const phone = compile(await read('lib/config/public-contact-phone.ts'), {}, '({PUBLIC_CONTACT_PHONE})');
const defaults = compile(await read('lib/config/platform-config.ts'), {...phone,cache: fn => fn,requireAdminClient:never,logger:{error:never,warn:never}}, '({PLATFORM_DEFAULTS})');
const qa = compile(await read('lib/website-builder/publish-qa.ts'), {...defaults,...design,...gate,...library,validateSiteConfig:never}, '({classifyImageSource,findCrossTenantAssets})');
const correction = compile(await read(dir + 'correction.ts'), {...qa,...library,...pictures,...gate}, '({correctLeakedPictures})');
const engine = compile(await read(dir + 'index.ts'), {...brand,...layout,...pictures}, '({runAssetEngine})');

export const { resolveBrandKit } = brand;
export const { runAssetEngine } = engine;
export const { correctLeakedPictures } = correction;
export const { findCrossTenantAssets } = qa;

export const fixtureBrandKit = Object.freeze({
  primaryColor: '#102b3f', accentColor: '#caa96c', backgroundColor: '#fbf8f1',
  textColor: '#162c3b', templateId: 'executive',
});

export async function createAssetEngineDeps({userId, websiteId}) {
  let serial = 0;
  return {
    listOwnAssets: async () => [],
    searchLicensed: async () => [],
    storeLicensed: never,
    storeGenerated: async (svg, name) => {
      if (!svg.includes('<svg')) throw new Error('Generated fixture did not contain artwork');
      return {url: 'https://fixture.supabase.co/storage/v1/object/public/website-assets/' + encodeURIComponent(userId) + '/' + encodeURIComponent(websiteId || 'fixture-site') + '/' + encodeURIComponent(name) + '-' + (++serial) + '.svg'};
    },
    platformLibrary: [],
    maxLicensedResolutions: 0,
  };
}
