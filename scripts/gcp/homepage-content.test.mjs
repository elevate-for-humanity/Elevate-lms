import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {load} from 'js-yaml';
import {normalizeHomepageText, assertHomepageHostShopContract, assertBookkeepingSpotlightContract, assertBookkeepingNavigationContract} from './homepage-content.mjs';

test('Bookkeeping renders its public outline and video with enrollment closed', () => {
 const html = '<main><h1>Bookkeeping / Financial Literacy</h1><h2>Program outline</h2><iframe src="https://open.spotify.com/embed/episode/5oL9hZPhgmCkXOliXYY15l"></iframe><p>New enrollment for this offering is currently closed.</p><a href="https://app.elevateforhumanity.org/learner/dashboard">Open student dashboard</a></main>';
 assert.doesNotThrow(() => assertBookkeepingSpotlightContract(html));
 assert.throws(() => assertBookkeepingSpotlightContract(html.replace('Bookkeeping / Financial Literacy', 'Bookkeeping')));
 assert.throws(() => assertBookkeepingSpotlightContract(html.replace('<main>', '<section>').replace('</main>', '</section>')));
 assert.throws(() => assertBookkeepingSpotlightContract(html.replace('New enrollment for this offering is currently closed', 'Apply today')));
 assert.throws(() => assertBookkeepingSpotlightContract(html.replace('</main>', '<a href="/apply/student?program=bookkeeping">Apply</a></main>')));
 assert.doesNotThrow(() => assertBookkeepingSpotlightContract('<nav><a href="/apply">Apply</a></nav>' + html));
 const {jobs} = load(readFileSync(new URL('../../.github/workflows/deploy-google-marketing-trigger.yml', import.meta.url), 'utf8'));
 const acceptance = jobs.deploy.steps.find(row => row.name === 'Verify public website serves exact commit and requested homepage').run;
 assert.ok(acceptance.includes('assertBookkeepingSpotlightContract(await spotlight.text())'));
 assert.ok(acceptance.includes("'/programs/bookkeeping/apply'"));
 assert.ok(acceptance.includes("'/enroll/bookkeeping'"));
 assert.ok(acceptance.includes("'/api/enroll/program/bookkeeping'"));
 assert.ok(acceptance.includes('response.status!==410'));
 assert.ok(acceptance.includes('assertBookkeepingNavigationContract(html)'));
 assert.throws(() => assertBookkeepingSpotlightContract(html + '<section><a href="/programs/financial-literacy">Financial Literacy pathway</a></section>'));
 assert.throws(() => assertBookkeepingSpotlightContract(html + '<section><a href="/apply/student?program=financial-literacy">Apply for this program</a></section>'));
 assert.doesNotThrow(() => assertBookkeepingSpotlightContract(html + '<nav><a href="/programs/bookkeeping">Bookkeeping &amp; Financial Literacy</a></nav>'));
});
test('approved informational navigation must actually render', () => {
 const link = '<nav><a href="/programs/bookkeeping">Bookkeeping &amp; Financial Literacy</a></nav>';
 assert.doesNotThrow(() => assertBookkeepingNavigationContract(link));
 assert.doesNotThrow(() => assertBookkeepingNavigationContract(link.replace('Bookkeeping &amp; Financial Literacy', 'Financial Literacy/Bookkeeping')));
 assert.throws(() => assertBookkeepingNavigationContract('<script>' + JSON.stringify(link) + '</script>'));
 assert.throws(() => assertBookkeepingNavigationContract(link.replace('/programs/bookkeeping', '/programs/bookkeeping/apply')));
});
test('finds the business heading across responsive spans and soft hyphens',()=>{
 const html='<h3>Business &amp; <span class="sm:hidden">Entrepre&shy;neurship</span><span class="hidden sm:inline">Entrepreneurship</span></h3>';
 assert.ok(normalizeHomepageText(html).includes('Business & Entrepreneurship'));
});
test('does not accept a missing heading from serialized script data',()=>{
 assert.equal(normalizeHomepageText('<script>Business & Entrepreneurship</script><h1>Training</h1>'),'Training');
});
test('decodes numeric ampersands and collapses content whitespace',()=>{
 assert.equal(normalizeHomepageText('<h3>Business &#38;\n Entrepreneurship</h3>'),'Business & Entrepreneurship');
});

const hostShop = `<section id="barber-beauty-network" aria-labelledby="featured-host-shop-heading"
 data-scroll-narration data-narration="Train with licensed supervision." data-narration-style="instructor">
 <h2 id="featured-host-shop-heading">Barber &amp; Beauty Apprenticeships</h2>
 <a href="/partners/host-shops">Join as a Host Shop</a>
 <a href="/barber-and-beauty-apprenticeships">Explore Barber &amp; Beauty</a>
 <div data-featured-shops><article data-featured-shop="Working salon">
 <a href="/host-shops/working-salon"><img src="/images/salon.webp" alt="Licensed mentor inside a working salon"></a>
 </article></div></section>`;

test('accepts the approved combined beauty landmark without retired promotional wording', () => {
 assert.doesNotThrow(() => assertHomepageHostShopContract(hostShop));
});
for (const [label, broken] of [
 ['missing region', `<script>${JSON.stringify(hostShop)}</script>`],
 ['broken accessible label', hostShop.replace('aria-labelledby="featured-host-shop-heading"', 'aria-labelledby="missing"')],
 ['retired heading', hostShop.replace('Barber &amp; Beauty Apprenticeships', 'Real shops. Real experience.')],
 ['missing narration', hostShop.replace('data-scroll-narration', 'data-unrelated')],
 ['missing shop photographs', hostShop.replace('data-featured-shop="Working salon"', 'data-unrelated')],
 ['unlabeled photograph', hostShop.replace('Licensed mentor inside a working salon', '')],
 ['broken join destination', hostShop.replace('/partners/host-shops', '/missing')],
 ['broken shop destination', hostShop.replace('/host-shops/working-salon', '/missing')],
]) test(`rejects ${label}`, () => assert.throws(() => assertHomepageHostShopContract(broken)));

test('exact-release acceptance runs homepage and canonical enrollment regressions on all five devices', () => {
 const {jobs} = load(readFileSync(new URL('../../.github/workflows/registered-apprenticeship-e2e.yml', import.meta.url), 'utf8'));
 const publicJob = jobs['hvac-public-playback'];
 const devices = publicJob.strategy.matrix.include.map(row => row.device);
 for (const device of ['desktop-chrome','laptop-chrome','tablet-chrome','iphone-webkit','android-chrome']) assert.ok(devices.includes(device), device);
 const step = publicJob.steps.find(row => row.name === 'Verify released homepage and canonical enrollment on every device');
 for (const file of ['home-config-leaks.spec.ts','canonical-application-flow.spec.ts']) assert.ok(step.run.includes(file), file);
 assert.ok(step.run.includes('--project=${{ matrix.device }}'));
 assert.ok(publicJob.steps.find(row => row.name === 'Capture the live Marketing release being tested').run.includes('version.commitSha, process.env.EXPECTED_MARKETING_SHA'));
});

test('beauty directory acceptance covers the laptop production gap without repeating the four-device portal audit', () => {
 const {jobs} = load(readFileSync(new URL('../../.github/workflows/registered-apprenticeship-e2e.yml', import.meta.url), 'utf8'));
 const steps = jobs['hvac-public-playback'].steps;
 const step = steps.find(row => row.name === 'Verify beauty Host Shop navigation, slideshow controls and images');
 assert.equal(step.if, "github.event_name == 'pull_request' || matrix.device == 'laptop-chrome'");
 const grep = step.run.match(/--grep '([^']+)'/)[1];
 const pattern = new RegExp(grep);
 for (const path of ['', '/barber', '/cosmetology', '/esthetician', '/nail-technician']) {
   assert.ok(pattern.test('navigation destination /partners/host-shops' + path + ': content, images, layout and client errors'), path);
 }
 assert.ok(!pattern.test('navigation destination /partners/host-shop/apply: content, images, layout and client errors'));
 assert.ok(step.run.includes('--project=${{ matrix.device }}'));
 for (const [name, before] of [
  ['Verify the explicit Marketing deployment receipt before public QA', true],
  ['Verify the attested Marketing release remained live through public QA', false],
 ]) {
  const receipt = steps.find(row => row.name === name);
  assert.notEqual(receipt, undefined);
  assert.equal(steps.indexOf(receipt) < steps.indexOf(step), before);
  assert.equal(receipt.if, "github.event_name == 'workflow_dispatch' || github.event_name == 'workflow_run'");
  assert.match(receipt.env.ACCEPTANCE_SHA, /github\.event\.workflow_run\.head_sha/);
  assert.match(receipt.env.ACCEPTANCE_RUN_ID, /github\.event\.workflow_run\.id/);
 }
 const portal = jobs['production-authenticated-e2e'].steps.find(row => row.name === 'Verify public hydration, startup stability and audible-media exclusivity');
 for (const device of ['desktop-chrome','tablet-chrome','iphone-webkit','android-chrome']) assert.ok(portal.run.includes('--project=' + device), device);
});
