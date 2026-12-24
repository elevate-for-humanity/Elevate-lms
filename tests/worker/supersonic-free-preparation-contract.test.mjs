import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const base = 'apps/marketing/app/tax-software/';
const read = path => readFileSync(base + path, 'utf8');
test('offer copy is shared across homepage, pricing and inquiry', () => {
  const offer = read('_components/FreePreparationOffers.tsx');
  for (const label of ['First W-2 free','Seniors','Students','People with disabilities']) {
    assert.ok(offer.includes("title: '" + label + "'"), label);
  }
  assert.match(offer, /qualifying simple return preparation/);
  assert.match(offer, /additional forms, state preparation or optional services may have separate disclosed charges/);
  assert.match(offer, /Preparation is not IRS submission/);
  assert.match(read('page.tsx'), /<FreePreparationOffers \/>/);
  assert.match(read('pricing/page.tsx'), /<FreePreparationOffers \/>/);
  assert.match(read('contact/page.tsx'), /<FreePreparationOffers contact \/>/);
});
test('free pricing is presented as a finished offer, not repeated bare zero amounts', () => {
  const offer = read('_components/FreePreparationOffers.tsx');
  assert.doesNotMatch(offer, /\$0/);
  assert.match(offer, />Free<\/p>/);
  assert.match(offer, /qualifies for free preparation/);

  const pricing = read('pricing/page.tsx');
  assert.doesNotMatch(pricing, /SELF_FILE_BASE_PRICE/);
  assert.match(pricing, />Free<\/p>/);
  assert.match(pricing, /Preparation is free\. Electronic transmission is/);
  assert.match(pricing, /per return, so a federal-only return is/);

  const paymentOptions = read('_components/TaxPaymentOptions.tsx');
  assert.doesNotMatch(paymentOptions, /current software fee is \$0/);
  assert.match(paymentOptions, /No software fee is currently due/);

  const returnWorkspace = read('self-file/return/page.tsx');
  assert.match(returnWorkspace, /quote\.total === 0 \? 'FREE'/);
});
test('EPS artwork is visibly embedded, not offered only as bare PDF links', () => {
  const bankProducts = read('bank-products/page.tsx');
  assert.match(bankProducts, /EPS_APPROVED_ARTWORK\.map/);
  assert.match(bankProducts, /<iframe/);
  assert.match(bankProducts, /EPS artwork preview/);
  assert.match(bankProducts, /shown exactly as supplied/);
  assert.match(bankProducts, /Open full PDF/);
});
test('free offer journey reaches existing, non-payment contact form', () => {
  assert.match(read('page.tsx'), /href="#free-preparation"/);
  const offer = read('_components/FreePreparationOffers.tsx');
  assert.match(offer, /id="free-preparation"/);
  assert.match(offer, /contact \? '#request-help' : '\/tax-software\/contact#free-preparation'/);
  const inquiry = read('contact/InquiryForm.tsx');
  assert.match(inquiry, /id="request-help"/);
  assert.match(inquiry, /value="free-preparation"/);
  assert.match(inquiry, /fetch\('\/api\/tax\/contact'/);
  assert.match(inquiry, /medical information/);
});
