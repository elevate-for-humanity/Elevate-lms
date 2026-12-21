/** Internal Elevate identifiers, NOT vendor ordering SKUs or Compass exam IDs. */
export const CERTIPORT_CODE_ALIASES: Readonly<Record<string, string>> = Object.freeze({
  'QB-ONLINE': 'QBOCU',
});

export function canonicalCertiportCode(value: string): string {
  return Object.hasOwn(CERTIPORT_CODE_ALIASES, value) ? CERTIPORT_CODE_ALIASES[value]! : value;
}

/** Desktop remains readable in historical records, but is not a bookkeeping target. */
export const PROGRAM_CERTIPORT_MAP: Readonly<Record<string, readonly string[]>> = Object.freeze({
  bookkeeping: Object.freeze(['ICBP', 'QBOCU']),
  'it-help-desk': Object.freeze(['ITS-NETWORKING', 'ITS-CYBERSECURITY']),
  entrepreneurship: Object.freeze(['ESB-V2-US']),
});

export function certiportCodesForProgram(programSlug: string): string[] {
  return Object.hasOwn(PROGRAM_CERTIPORT_MAP, programSlug)
    ? [...PROGRAM_CERTIPORT_MAP[programSlug]!] : [];
}
