import 'server-only';

import type { HubOperatorDatabase } from '@/lib/hub-operator/grants';

/**
 * Operator notifications, on the platform's admin_alerts pattern.
 *
 * Two silent gaps close here (owner direction, Dec 24, 2026 — a
 * requirement, not a conditional):
 *  1. Hub bookings: creating or confirming a hub booking writes an alert,
 *     so the hub operator (Paul) is notified instead of learning about a
 *     booking only by opening a screen.
 *  2. Tenant-site leads: inserting a tenant_site_leads row writes an
 *     alert carrying the site owner's user id, so the owner is notified
 *     when a lead comes in on their site.
 *
 * Alerts are best-effort: a failed alert insert never fails the booking or
 * the lead that produced it.
 */

export interface HubBookingAlertInput {
  kind: 'room' | 'service_appointment';
  bookingId: string;
  event: 'created' | 'confirmed';
  bookerName: string;
  bookerEmail: string;
  startAt: string;
  endAt: string;
  label: string; // room name, or "Service with Provider"
  status: string;
}

export function buildHubBookingAlert(input: HubBookingAlertInput) {
  const what = input.kind === 'room' ? 'Room booking' : 'Service appointment';
  const message =
    input.event === 'confirmed'
      ? `${what} confirmed: ${input.label} for ${input.bookerName} at ${input.startAt}.`
      : `New ${what.toLowerCase()}: ${input.label} for ${input.bookerName} at ${input.startAt} (${input.status}).`;
  return {
    alert_type: 'hub_booking',
    severity: 'info',
    message,
    metadata: {
      source: 'prestige_elevation_hub',
      booking_kind: input.kind,
      booking_id: input.bookingId,
      event: input.event,
      booker_name: input.bookerName,
      booker_email: input.bookerEmail,
      start_at: input.startAt,
      end_at: input.endAt,
      label: input.label,
      status: input.status,
    },
  };
}

export interface TenantLeadAlertInput {
  websiteId: string;
  ownerUserId: string | null;
  siteName: string | null;
  leadName: string;
  leadEmail: string;
  sourcePath: string;
}

export function buildTenantLeadAlert(input: TenantLeadAlertInput) {
  const site = input.siteName ? ` on ${input.siteName}` : '';
  return {
    alert_type: 'tenant_site_lead',
    severity: 'info',
    message: `New website lead${site}: ${input.leadName} (${input.leadEmail}) via ${input.sourcePath}.`,
    metadata: {
      source: 'tenant_site_lead',
      website_id: input.websiteId,
      owner_user_id: input.ownerUserId,
      lead_name: input.leadName,
      lead_email: input.leadEmail,
      source_path: input.sourcePath,
    },
  };
}

export async function notifyHubBooking(
  db: HubOperatorDatabase,
  input: HubBookingAlertInput,
): Promise<void> {
  try {
    await db.from('admin_alerts').insert(buildHubBookingAlert(input));
  } catch {
    // Best-effort by design: notifications never fail a booking.
  }
}

export async function notifyTenantSiteLead(
  db: HubOperatorDatabase,
  input: TenantLeadAlertInput,
): Promise<void> {
  try {
    await db.from('admin_alerts').insert(buildTenantLeadAlert(input));
  } catch {
    // Best-effort by design: notifications never fail a lead.
  }
}

export interface OperatorAlert {
  id: string;
  alertType: string;
  message: string;
  createdAt: string;
  metadata: Record<string, unknown>;
}

/** Recent hub-booking alerts for the operator dashboard's alert strip. */
export async function loadHubBookingAlerts(
  db: HubOperatorDatabase,
  limit = 10,
): Promise<OperatorAlert[]> {
  const { data, error } = await db
    .from('admin_alerts')
    .select('id, alert_type, message, metadata, created_at')
    .eq('alert_type', 'hub_booking')
    .eq('resolved', false)
    .order('created_at', { ascending: false })
    .limit(limit);
  if (error) return [];
  return (data ?? []).map((row: any) => ({
    id: row.id,
    alertType: row.alert_type,
    message: row.message,
    createdAt: row.created_at,
    metadata: (row.metadata ?? {}) as Record<string, unknown>,
  }));
}

/** Recent lead alerts for one site owner (Paul's own site leads). */
export async function loadOwnerLeadAlerts(
  db: HubOperatorDatabase,
  ownerUserId: string,
  limit = 10,
): Promise<OperatorAlert[]> {
  const { data, error } = await db
    .from('admin_alerts')
    .select('id, alert_type, message, metadata, created_at')
    .eq('alert_type', 'tenant_site_lead')
    .eq('resolved', false)
    .order('created_at', { ascending: false })
    .limit(50);
  if (error) return [];
  return (data ?? [])
    .filter((row: any) => row.metadata?.owner_user_id === ownerUserId)
    .slice(0, limit)
    .map((row: any) => ({
      id: row.id,
      alertType: row.alert_type,
      message: row.message,
      createdAt: row.created_at,
      metadata: (row.metadata ?? {}) as Record<string, unknown>,
    }));
}
