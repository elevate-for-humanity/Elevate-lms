import { BILLING_PROVIDERS, type BillingProvider } from './contracts';

export interface BillingProviderConfig {
  primary: BillingProvider;
}

/** Active billing runs only on the canonical providers (QuickBooks / PayPal). */
export function getBillingProviderConfig(env: NodeJS.ProcessEnv = process.env): BillingProviderConfig {
  const requested = String(env.BILLING_PROVIDER || 'quickbooks').toLowerCase();
  if (!(BILLING_PROVIDERS as readonly string[]).includes(requested)) {
    throw new Error(
      `Invalid billing configuration: ${requested} is not an active billing provider. Use QuickBooks or PayPal.`,
    );
  }
  return { primary: requested as BillingProvider };
}

export function assertProviderCanCreateCharges(
  provider: BillingProvider,
  config: BillingProviderConfig = getBillingProviderConfig(),
): void {
  if (provider !== config.primary) throw new Error(`${provider} is not the active billing provider.`);
}

export async function loadBillingProviderConfig(db: any): Promise<BillingProviderConfig> {
  const { data, error } = await db
    .from('platform_settings')
    .select('key,value')
    .eq('key', 'billing_provider');
  if (error) throw new Error(`Could not load billing settings: ${error.message}`);
  const stored = Object.fromEntries((data || []).map((row: any) => [row.key, row.value]));
  return getBillingProviderConfig({
    ...process.env,
    BILLING_PROVIDER: stored.billing_provider || process.env.BILLING_PROVIDER,
  });
}
