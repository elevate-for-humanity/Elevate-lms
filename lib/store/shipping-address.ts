export type CartShippingAddress = { address: string; city: string; state: string; zip_code: string };

export function readCartShippingAddress(value: unknown): CartShippingAddress | null {
  if (!value || typeof value !== 'object') return null;
  const entry = value as Record<string, unknown>;
  function field(key: string, limit: number): string {
    const input = entry[key];
    return typeof input === 'string' && input.length <= limit ? input.trim() : '';
  }
  const address = field('address', 240);
  const city = field('city', 100);
  const state = field('state', 100);
  const zip_code = field('zip_code', 20);
  return address && city && state && zip_code ? { address, city, state, zip_code } : null;
}
