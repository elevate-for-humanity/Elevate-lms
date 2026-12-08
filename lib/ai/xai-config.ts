import 'server-only';

/** Official runtime credential followed by supported legacy bindings. */
export const XAI_SECRET_KEYS = [
  'XAI_API_KEY',
  'GROK_API_KEY',
  'XAI_API_TOKEN',
  'GROK_API_TOKEN',
] as const;
type XAISecrets = Readonly<Record<string, string | undefined>>;

export function resolveXAIAPIKey(secrets: XAISecrets): string {
  for (const key of XAI_SECRET_KEYS) {
    const value = secrets[key]?.trim();
    if (value) return value;
  }
  return '';
}

export function getXAIAPIKey(secrets: XAISecrets = process.env): string {
  return resolveXAIAPIKey(secrets);
}

export function isXAIConfigured(secrets: XAISecrets = process.env): boolean {
  return resolveXAIAPIKey(secrets).length >= 12;
}
