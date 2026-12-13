/** Publish only supplied assets with source-backed website usage permission. */
export const APPROVED_VENDOR_LOGOS = [
  {
    name: 'ACT WorkKeys',
    src: '/images/partners/act-official-provided-2026.png',
    width: 834,
    height: 135,
    href: '/testing',
    description: 'Workforce skills assessment resources',
    // Official asset supplied by Tabetha Hartman from ACT marketing, March 2026.
    // Credential verification: ACT's own published NCRC verification page
    // (stated in ACT's certificate materials: act.org/certificate/verify.html).
    verifyHref: 'http://www.act.org/certificate/verify.html',
    verifyLabel: 'Verify an ACT NCRC credential with ACT',
  },
] as const;
