export const ANTHROPIC_KEY_ALIASES = [
  'ANTHROPIC_API_KEY',
  'CLAUDE_API_KEY',
  'ANTHROPIC_API_TOKEN',
] as const;

type AnthropicSecrets = Readonly<Record<string, string | undefined>>;

export function getAnthropicAPIKey(secrets: AnthropicSecrets = process.env): string {
  for (const key of ANTHROPIC_KEY_ALIASES) {
    const value = secrets[key]?.trim();
    if (value) return value;
  }
  return '';
}

export function isAnthropicConfigured(secrets: AnthropicSecrets = process.env): boolean {
  return getAnthropicAPIKey(secrets).length >= 12;
}
