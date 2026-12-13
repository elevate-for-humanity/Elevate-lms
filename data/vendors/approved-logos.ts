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
  {
    name: 'Mainstream Engineering — EPA Certified Proctor Location',
    src: '/images/partners/mainstream-epa-proctor-official-provided-2026.png',
    width: 500,
    height: 500,
    href: '/testing',
    description: 'EPA Section 608 certification testing at an approved proctor location',
    // Genuine seal supplied by Mainstream Engineering (Missy Tucker-Simmen,
    // info@epatest.com): approval confirmed Feb 20, 2026 ("you are an approved
    // testing center"; "I will send you an approved logo to use") and the
    // approved logo files were sent Feb 24, 2026 (EDU mailbox message
    // 19c8fef8a2adee9b, attachments MS_EPA_PROCTOR_LOGO.jpg / .png).
    // Downloaded bytes are published unmodified (PNG sha256
    // 7d45e41a2ceb7fb08a0c6b3e88ce9bc9e2e7f068743e228e69f097a5f59ad798).
    // No vendor-published credential-verification URL was stated in the
    // approval correspondence, so no verifyHref is recorded for this mark.
  },
] as const;
