import {describe,it,expect} from 'vitest';
import {observedLicenseEvidence} from '@/lib/ultimate-course-builder/adapters/platform-media';
describe('existing Envato license evidence',()=>{
 it('does not accept a historical product listing as its own license', () => {
   const listing = 'https://elements.envato.com/product';
   expect(observedLicenseEvidence({item_url:listing,metadata:{license_evidence_url:listing}})).toBeUndefined();
 });
 it.each(['https://elements.envato.com/license-terms?ref=workspace', 'unverified', 'http://insecure.com/file'])(
   'rejects unverified license document %s', license_document_url => {
     expect(observedLicenseEvidence({license_document_url})).toBeUndefined();
   });
 it.each(['not-a-date', '2999-01-01'])('rejects invalid item capture time %s', licenseObservedAt => {
   expect(observedLicenseEvidence({provider_item_id:'item',metadata:{licenseObserved:true,licenseObservedAt,
     licenseTermsUrl:'https://elements.envato.com/license-terms'}})).toBeUndefined();
 });
 it('uses an existing item license document without repurchasing',()=>{
  expect(observedLicenseEvidence({license_document_url:'https://example.org/item-license.pdf'})).toBe('https://example.org/item-license.pdf');
 });
 it('retains an observed licensed item with its capture evidence',()=>{
  expect(observedLicenseEvidence({provider_item_id:'item',metadata:{licenseObserved:true,licenseObservedAt:'2026-09-21',licenseTermsUrl:'https://elements.envato.com/license-terms'}})).toBe('https://elements.envato.com/license-terms');
 });
 it('does not manufacture a license from the terms page alone',()=>{
  expect(observedLicenseEvidence({provider_item_id:'item',metadata:{licenseTermsUrl:'https://elements.envato.com/license-terms'}})).toBeUndefined();
 });
});
