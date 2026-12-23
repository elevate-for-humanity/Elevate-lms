import 'server-only';

import { requireAdminClient } from '@/lib/supabase/admin';
import {
  timeToMinutes,
  type AvailabilityWindow,
  type BlockingInterval,
} from '@/lib/prestige-elevation/availability';

/**
 * Prestige Elevation Hub — server-side configuration loaders.
 *
 * The hub's public facts (name, address) are owner-given and fixed here.
 * Everything bookable — rooms, rates, services, prices, providers and
 * their availability windows — is a configuration row in the hub_*
 * tables, entered by the owner. Loaders return only configured rows;
 * nothing is invented to fill an empty configuration.
 */
export const HUB = {
  name: 'Prestige Elevation Hub',
  spaceName: 'Prestige Elevation Coworking Space',
  addressLines: ['120 East Market Street, Suite 560', 'Indianapolis, IN 46204'],
} as const;

export interface HubRoom {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  capacity: number | null;
  amenities: string[];
  photoUrl: string | null;
  hourlyRateCents: number | null;
  dailyRateCents: number | null;
}

export interface HubService {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  durationMinutes: number;
  priceCents: number | null;
}

export interface HubProvider {
  id: string;
  displayName: string;
  roleLabel: string | null;
  bio: string | null;
  photoUrl: string | null;
  serviceIds: string[];
  windows: AvailabilityWindow[];
}

type Database = Awaited<ReturnType<typeof requireAdminClient>>;

export async function getHubDb(): Promise<Database> {
  return requireAdminClient();
}

export async function loadHubRooms(db: Database): Promise<HubRoom[]> {
  const { data, error } = await db
    .from('hub_rooms')
    .select('id, slug, name, description, capacity, amenities, photo_url, hourly_rate_cents, daily_rate_cents')
    .eq('is_active', true)
    .order('sort_order')
    .order('name');
  if (error) throw new Error('Hub rooms are unavailable.');
  return (data ?? []).map((row: any) => ({
    id: row.id,
    slug: row.slug,
    name: row.name,
    description: row.description,
    capacity: row.capacity,
    amenities: Array.isArray(row.amenities) ? row.amenities : [],
    photoUrl: row.photo_url,
    hourlyRateCents: row.hourly_rate_cents,
    dailyRateCents: row.daily_rate_cents,
  }));
}

export async function loadHubRoom(db: Database, roomId: string): Promise<HubRoom | null> {
  const rooms = await loadHubRooms(db);
  return rooms.find((room) => room.id === roomId) ?? null;
}

export async function loadHubServices(db: Database): Promise<HubService[]> {
  const { data, error } = await db
    .from('hub_services')
    .select('id, slug, name, description, duration_minutes, price_cents')
    .eq('is_active', true)
    .order('sort_order')
    .order('name');
  if (error) throw new Error('Hub services are unavailable.');
  return (data ?? []).map((row: any) => ({
    id: row.id,
    slug: row.slug,
    name: row.name,
    description: row.description,
    durationMinutes: row.duration_minutes,
    priceCents: row.price_cents,
  }));
}

export async function loadHubProviders(db: Database): Promise<HubProvider[]> {
  const [providers, links, windows] = await Promise.all([
    db
      .from('hub_providers')
      .select('id, display_name, role_label, bio, photo_url')
      .eq('is_active', true)
      .order('sort_order')
      .order('display_name'),
    db.from('hub_provider_services').select('provider_id, service_id'),
    db
      .from('hub_availability_windows')
      .select('provider_id, weekday, start_time, end_time')
      .eq('is_active', true),
  ]);
  if (providers.error || links.error || windows.error)
    throw new Error('Hub providers are unavailable.');
  const serviceIdsByProvider = new Map<string, string[]>();
  for (const link of links.data ?? []) {
    const list = serviceIdsByProvider.get(link.provider_id) ?? [];
    list.push(link.service_id);
    serviceIdsByProvider.set(link.provider_id, list);
  }
  const windowsByProvider = new Map<string, AvailabilityWindow[]>();
  for (const window of windows.data ?? []) {
    const list = windowsByProvider.get(window.provider_id) ?? [];
    list.push({
      weekday: window.weekday,
      startMinutes: timeToMinutes(window.start_time),
      endMinutes: timeToMinutes(window.end_time),
    });
    windowsByProvider.set(window.provider_id, list);
  }
  return (providers.data ?? []).map((row: any) => ({
    id: row.id,
    displayName: row.display_name,
    roleLabel: row.role_label,
    bio: row.bio,
    photoUrl: row.photo_url,
    serviceIds: serviceIdsByProvider.get(row.id) ?? [],
    windows: windowsByProvider.get(row.id) ?? [],
  }));
}

/** Blocking intervals only — never returns booker contact details. */
export async function loadRoomBookings(
  db: Database,
  roomId: string,
  fromIso: string,
  toIso: string,
): Promise<BlockingInterval[]> {
  const { data, error } = await db
    .from('hub_room_bookings')
    .select('start_at, end_at, status, created_at')
    .eq('room_id', roomId)
    .in('status', ['confirmed', 'pending_payment'])
    .lt('start_at', toIso)
    .gt('end_at', fromIso);
  if (error) throw new Error('Room bookings are unavailable.');
  return (data ?? []).map((row: any) => ({
    startAt: row.start_at,
    endAt: row.end_at,
    status: row.status,
    createdAt: row.created_at,
  }));
}

/** Blocking intervals only — never returns client contact details. */
export async function loadProviderAppointments(
  db: Database,
  providerId: string,
  fromIso: string,
  toIso: string,
): Promise<BlockingInterval[]> {
  const { data, error } = await db
    .from('hub_service_appointments')
    .select('start_at, end_at, status, created_at')
    .eq('provider_id', providerId)
    .in('status', ['confirmed', 'pending_payment'])
    .lt('start_at', toIso)
    .gt('end_at', fromIso);
  if (error) throw new Error('Provider appointments are unavailable.');
  return (data ?? []).map((row: any) => ({
    startAt: row.start_at,
    endAt: row.end_at,
    status: row.status,
    createdAt: row.created_at,
  }));
}
