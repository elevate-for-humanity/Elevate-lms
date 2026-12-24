import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Regression pin for the Dec 24, 2026 live find: the hub checkout route's
 * email pattern was written with doubled backslashes (`[^\\s@]`, `\\.`),
 * which excludes the letter "s" from every address segment and demands a
 * literal backslash before the domain dot — so every real booker email was
 * rejected with "Enter your name, a valid email, and a checkout attempt."
 * while a malformed backslash address passed. The route is exercised here
 * by evaluating the exact pattern literal the route ships.
 */
const source = readFileSync(
  join(process.cwd(), 'apps/marketing/app/api/prestige-elevation/checkout/route.ts'),
  'utf8',
);

function routeEmailPattern(): RegExp {
  const match = source.match(/(\/\^\[[^\n]*?\$)\//);
  expect(match, 'checkout route should validate email with an anchored pattern').not.toBeNull();
  return new RegExp(match![1].slice(1, -1));
}

describe('prestige elevation checkout email validation', () => {
  it('does not ship the doubled-backslash pattern', () => {
    expect(source).not.toContain('[^\\\\s@]');
    expect(source).not.toContain('\\\\.[^');
  });

  it('accepts ordinary booker emails, including addresses containing the letter s', () => {
    const pattern = routeEmailPattern();
    for (const email of [
      'test@example.com',
      'sandra.smith@gmail.com',
      'booker@prestigehub.org',
      'first.last+rooms@company.co.uk',
    ]) {
      expect(pattern.test(email), email).toBe(true);
    }
  });

  it('rejects malformed addresses, including the backslash shape the old pattern demanded', () => {
    const pattern = routeEmailPattern();
    for (const email of ['walk@example\\xcom', 'not-an-email', 'a@b', '@example.com', 'a b@example.com']) {
      expect(pattern.test(email), email).toBe(false);
    }
  });
});
