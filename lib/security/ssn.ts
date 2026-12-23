import crypto from 'crypto';
import { logger } from '@/lib/logger';

let warnedMissingSalt = false;

function getSSNSalt(): string {
  const salt = process.env.SSN_SALT?.trim();
  if (!salt) {
    if (!warnedMissingSalt && typeof window === 'undefined' && process.env.NODE_ENV === 'production') {
      warnedMissingSalt = true;
      logger.warn('SSN_SALT environment variable is not set. SSN hashing cannot proceed.');
    }
    throw new Error('SSN_SALT environment variable is required for SSN operations.');
  }
  return salt;
}

/**
 * Hash an SSN for secure storage.
 * Never store plain-text SSNs. The salt is read at operation time because
 * production secrets may be hydrated after module import.
 */
export function hashSSN(ssn: string): string {
  const cleaned = ssn.replace(/\D/g, '');
  if (cleaned.length !== 9) throw new Error('A valid 9-digit SSN is required.');
  return crypto
    .createHash('sha256')
    .update(cleaned + getSSNSalt())
    .digest('hex');
}

export function getSSNLast4(ssn: string): string {
  const cleaned = ssn.replace(/\D/g, '');
  return cleaned.slice(-4);
}

export function maskSSN(ssn: string): string {
  return `XXX-XX-${getSSNLast4(ssn)}`;
}

export type TaxIdType = 'ssn' | 'itin';

/**
 * ITIN format (IRS): 9 digits, first digit 9, and the 4th-5th digits in
 * 50-65, 70-88, 90-92, or 94-99. An ITIN is a tax-processing number, not
 * an SSN — it must be accepted where an SSN is requested for identity /
 * enrollment purposes and stored labeled as an ITIN, never as an SSN.
 */
export function isValidITIN(value: string): boolean {
  const cleaned = value.replace(/\D/g, '');
  if (cleaned.length !== 9) return false;
  if (!cleaned.startsWith('9')) return false;
  const group = Number(cleaned.slice(3, 5));
  const inRange =
    (group >= 50 && group <= 65) ||
    (group >= 70 && group <= 88) ||
    (group >= 90 && group <= 92) ||
    (group >= 94 && group <= 99);
  if (!inRange) return false;
  if (/^(\d)\1{8}$/.test(cleaned)) return false;
  return true;
}

/** Classify a 9-digit tax ID as SSN or ITIN; null when neither validates. */
export function classifyTaxId(value: string): TaxIdType | null {
  if (isValidITIN(value)) return 'itin';
  if (isValidSSN(value)) return 'ssn';
  return null;
}

export function isValidTaxId(value: string): boolean {
  return classifyTaxId(value) !== null;
}

export function isValidSSN(ssn: string): boolean {
  const cleaned = ssn.replace(/\D/g, '');
  if (cleaned.length !== 9) return false;
  if (/^(\d)\1{8}$/.test(cleaned)) return false;
  if (['078051120', '219099999'].includes(cleaned)) return false;
  return true;
}

/**
 * Prepare SSN data for isolated secure_identity storage.
 * Returns only the hash and last four; never the full SSN.
 */
export function prepareSSNForStorage(ssn: string): { ssn_hash: string; ssn_last4: string } {
  if (!isValidSSN(ssn)) throw new Error('A valid 9-digit SSN is required.');
  return {
    ssn_hash: hashSSN(ssn),
    ssn_last4: getSSNLast4(ssn),
  };
}

/**
 * Prepare an SSN or ITIN for secure_identity storage, labeled by type so
 * downstream reporting (RAPIDS / WIOA) never mistakes an ITIN for an SSN.
 * Same hash + last4 pattern; the plaintext number is never stored.
 */
export function prepareTaxIdForStorage(value: string): {
  ssn_hash: string;
  ssn_last4: string;
  tax_id_type: TaxIdType;
} {
  const tax_id_type = classifyTaxId(value);
  if (!tax_id_type) throw new Error('A valid 9-digit Social Security number or ITIN is required.');
  return {
    ssn_hash: hashSSN(value),
    ssn_last4: getSSNLast4(value),
    tax_id_type,
  };
}
