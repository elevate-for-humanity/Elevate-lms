/** Pure payload validation for hub operator writes (unit-testable). */

export function cleanText(value: unknown, max = 500): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

export function nullableText(value: unknown, max = 2000): string | null {
  const text = cleanText(value, max);
  return text ? text : null;
}

export function slugify(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}

export function integerOrNull(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const number = typeof value === 'number' ? value : Number(value);
  return Number.isInteger(number) ? number : Number.NaN;
}

export function nonNegativeIntegerOrNull(value: unknown): number | null {
  const number = integerOrNull(value);
  if (number === null) return null;
  return Number.isInteger(number) && number >= 0 ? number : Number.NaN;
}

export function stringArray(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((item) => cleanText(item, 120)).filter(Boolean).slice(0, 50);
  if (typeof value === 'string') return value.split(',').map((item) => item.trim()).filter(Boolean).slice(0, 50);
  return [];
}

export interface RoomPayload {
  slug: string;
  name: string;
  description: string | null;
  capacity: number | null;
  amenities: string[];
  photo_url: string | null;
  hourly_rate_cents: number | null;
  daily_rate_cents: number | null;
  is_active: boolean;
  sort_order: number;
}

export function parseRoomPayload(body: any): RoomPayload | { error: string } {
  const name = cleanText(body?.name, 160);
  if (!name) return { error: 'Room name is required.' };
  const capacity = integerOrNull(body?.capacity);
  const hourly = nonNegativeIntegerOrNull(body?.hourlyRateCents);
  const daily = nonNegativeIntegerOrNull(body?.dailyRateCents);
  const sort = integerOrNull(body?.sortOrder ?? 0) ?? 0;
  if (Number.isNaN(capacity) || (capacity !== null && capacity < 1)) return { error: 'Capacity must be a positive whole number or empty.' };
  if (Number.isNaN(hourly) || Number.isNaN(daily)) return { error: 'Rates must be whole cents, zero, or empty.' };
  if (Number.isNaN(sort)) return { error: 'Sort order must be a whole number.' };
  return {
    slug: slugify(cleanText(body?.slug, 100) || name),
    name,
    description: nullableText(body?.description, 2000),
    capacity,
    amenities: stringArray(body?.amenities),
    photo_url: nullableText(body?.photoUrl, 1000),
    hourly_rate_cents: hourly,
    daily_rate_cents: daily,
    is_active: body?.isActive !== false,
    sort_order: sort,
  };
}

export interface ServicePayload {
  slug: string;
  name: string;
  description: string | null;
  duration_minutes: number;
  price_cents: number | null;
  is_active: boolean;
  sort_order: number;
}

export function parseServicePayload(body: any): ServicePayload | { error: string } {
  const name = cleanText(body?.name, 160);
  if (!name) return { error: 'Service name is required.' };
  const duration = integerOrNull(body?.durationMinutes);
  const price = nonNegativeIntegerOrNull(body?.priceCents);
  const sort = integerOrNull(body?.sortOrder ?? 0) ?? 0;
  if (!duration || Number.isNaN(duration) || duration < 1) return { error: 'Duration must be a positive whole number of minutes.' };
  if (Number.isNaN(price)) return { error: 'Price must be whole cents, zero, or empty.' };
  if (Number.isNaN(sort)) return { error: 'Sort order must be a whole number.' };
  return {
    slug: slugify(cleanText(body?.slug, 100) || name),
    name,
    description: nullableText(body?.description, 2000),
    duration_minutes: duration,
    price_cents: price,
    is_active: body?.isActive !== false,
    sort_order: sort,
  };
}

export interface AvailabilityWindowPayload {
  id?: string;
  weekday: number;
  start_time: string;
  end_time: string;
  is_active: boolean;
}

export function parseWindowPayload(value: any): AvailabilityWindowPayload | { error: string } {
  const weekday = integerOrNull(value?.weekday);
  const start = cleanText(value?.startTime ?? value?.start_time, 8);
  const end = cleanText(value?.endTime ?? value?.end_time, 8);
  if (weekday === null || Number.isNaN(weekday) || weekday < 0 || weekday > 6) return { error: 'Availability weekday must be 0 (Sunday) through 6 (Saturday).' };
  if (!/^\d{2}:\d{2}(:\d{2})?$/.test(start) || !/^\d{2}:\d{2}(:\d{2})?$/.test(end)) return { error: 'Availability times must use HH:MM format.' };
  const startNormalized = start.slice(0, 5);
  const endNormalized = end.slice(0, 5);
  if (endNormalized <= startNormalized) return { error: 'Availability end time must be after its start time.' };
  return {
    ...(typeof value?.id === 'string' && value.id ? { id: value.id } : {}),
    weekday,
    start_time: startNormalized,
    end_time: endNormalized,
    is_active: value?.isActive !== false && value?.is_active !== false,
  };
}

export interface ProviderPayload {
  display_name: string;
  role_label: string | null;
  bio: string | null;
  photo_url: string | null;
  is_active: boolean;
  sort_order: number;
  serviceIds: string[];
  windows: AvailabilityWindowPayload[];
}

export function parseProviderPayload(body: any): ProviderPayload | { error: string } {
  const displayName = cleanText(body?.displayName ?? body?.display_name, 160);
  if (!displayName) return { error: 'Provider name is required.' };
  const sort = integerOrNull(body?.sortOrder ?? 0) ?? 0;
  if (Number.isNaN(sort)) return { error: 'Sort order must be a whole number.' };
  const windows: AvailabilityWindowPayload[] = [];
  for (const raw of Array.isArray(body?.windows) ? body.windows.slice(0, 100) : []) {
    const parsed = parseWindowPayload(raw);
    if ('error' in parsed) return parsed;
    windows.push(parsed);
  }
  return {
    display_name: displayName,
    role_label: nullableText(body?.roleLabel ?? body?.role_label, 160),
    bio: nullableText(body?.bio, 3000),
    photo_url: nullableText(body?.photoUrl ?? body?.photo_url, 1000),
    is_active: body?.isActive !== false,
    sort_order: sort,
    serviceIds: Array.isArray(body?.serviceIds) ? body.serviceIds.filter((id: unknown) => typeof id === 'string').slice(0, 100) : [],
    windows,
  };
}

export function isError<T>(value: T | { error: string }): value is { error: string } {
  return Boolean(value && typeof value === 'object' && 'error' in value);
}
