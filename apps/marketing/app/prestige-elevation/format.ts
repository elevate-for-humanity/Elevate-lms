/** Shared display formatting for the Prestige Elevation Hub booking pages. */

export const HUB_TIME_ZONE = 'America/New_York';

export function formatMoney(cents: number): string {
  return `$${(cents / 100).toFixed(cents % 100 === 0 ? 0 : 2)}`;
}

export function formatEtTime(iso: string): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: HUB_TIME_ZONE,
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(iso));
}

export function formatEtDateTime(iso: string): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: HUB_TIME_ZONE,
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(iso));
}

/** Today's date in the hub's timezone, as YYYY-MM-DD for date inputs. */
export function todayEt(): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: HUB_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const value = (type: string) => String(parts.find((part) => part.type === type)?.value ?? '').padStart(2, '0');
  return `${value('year')}-${value('month')}-${value('day')}`;
}
