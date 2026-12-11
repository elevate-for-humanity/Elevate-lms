// Temporary public contact while the primary phone service is being repaired.
const e164 = '+13173143757';
const digits = e164.slice(2);
const display: string = `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;

export const PUBLIC_CONTACT_PHONE = {
  display,
  e164,
  href: `tel:${e164}`,
} as const;
