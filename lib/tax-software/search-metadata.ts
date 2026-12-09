import { PUBLIC_CONTACT_PHONE } from '@/lib/config/public-contact-phone';
export const supersonicBusiness = {
  '@context': 'https://schema.org',
  '@type': 'AccountingService',
  '@id': 'https://www.elevateforhumanity.org/tax#business',
  name: 'Supersonic Fast Cash',
  legalName: 'HOTT KAMODITTY',
  url: 'https://www.elevateforhumanity.org/tax',
  telephone: PUBLIC_CONTACT_PHONE.e164,
  email: 'supersonicfastcash@gmail.com',
  address: {
    '@type': 'PostalAddress',
    streetAddress: '120 Market, Suite 930',
    addressLocality: 'Indianapolis',
    addressRegion: 'IN',
    postalCode: '46204',
    addressCountry: 'US',
  },
  areaServed: { '@type': 'City', name: 'Indianapolis' },
  description:
    'Tax preparation service inquiries, professional tax assistance and tax business training in Indianapolis.',
};
