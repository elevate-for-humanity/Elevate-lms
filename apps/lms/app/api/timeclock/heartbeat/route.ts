import { logger } from '@/lib/logger';
import { getErrorContext, normalizeError } from '@/lib/errors/normalize-error';
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { withApiAudit } from '@/lib/audit/withApiAudit';
import { checkBarberSuspension, checkBillingHold } from '@/lib/barber/suspension';
import { getVerifiedUser } from '@/lib/auth/resolve-session';

const MAX_ACCURACY_M = 50;

/**
 * Haversine formula to calculate distance between two GPS coordinates
 */
function haversineDistance(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000; // Earth's radius in meters
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

async function _POST(request: NextRequest) {
  try {
    const rateLimited = await applyRateLimit(request, 'api');
    if (rateLimited) return rateLimited;

    const body = await request.json();
    const { progress_entry_id: progressEntryId, entry_id: legacyEntryId, lat, lng, accuracy_m } = body;
    const progress_entry_id = progressEntryId || legacyEntryId;

    // Accept the canonical field plus the existing apprentice UI field for backwards compatibility.
    if (!progress_entry_id || lat === undefined || lng === undefined) {
      return NextResponse.json(
        { error: 'Missing required fields: progress_entry_id (or entry_id), lat, lng' },
        { status: 400 },
      );
    }

    if (typeof lat !== 'number' || !Number.isFinite(lat) || Math.abs(lat) > 90 ||
        typeof lng !== 'number' || !Number.isFinite(lng) || Math.abs(lng) > 180 ||
        (accuracy_m !== undefined && (typeof accuracy_m !== 'number' ||
          !Number.isFinite(accuracy_m) || accuracy_m < 0 || accuracy_m > MAX_ACCURACY_M))) {
      return NextResponse.json({ error: 'Invalid or inaccurate GPS coordinates' }, { status: 400 });
    }

    // Verify authenticated user
    const authClient = await createClient();
    if (!authClient) {
      return NextResponse.json({ error: 'Database not configured' }, { status: 503 });
    }

    const verifiedSession = await getVerifiedUser(authClient);
    if (verifiedSession.status === 'verification_unavailable') {
      return NextResponse.json(
        {
          error: 'AUTH_PROVIDER_UNAVAILABLE',
          message: 'Authentication verification is temporarily unavailable. Retry shortly.',
        },
        { status: 503, headers: { 'Retry-After': '30' } },
      );
    }
    const user = verifiedSession.user;
    const authError = verifiedSession.error;
    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const supabase = await requireAdminClient();

    // Suspension gate — suspended accounts cannot send heartbeats
    if (supabase) {
      const suspended = await checkBarberSuspension(user.id, supabase);
      if (suspended) return suspended;
      const billingHeld = await checkBillingHold(user.id, supabase);
      if (billingHeld) return billingHeld;
    }
    if (!supabase) {
      return NextResponse.json({ error: 'Database not configured' }, { status: 503 });
    }

    // progress_entries has no FK to apprentices. Resolve ownership explicitly.
    const { data: entry, error: entryError } = await supabase
      .from('progress_entries')
      .select('id, clock_in_at, clock_out_at, site_id, auto_clocked_out, auto_clock_out_reason, apprentice_id')
      .eq('id', progress_entry_id)
      .maybeSingle();
    if (entryError) return NextResponse.json({ error: 'Shift lookup unavailable' }, { status: 503 });
    if (!entry) return NextResponse.json({ error: 'Progress entry not found' }, { status: 404 });

    const { data: owner, error: ownerError } = await supabase.from('apprentices')
      .select('id').eq('id', entry.apprentice_id).eq('user_id', user.id).maybeSingle();
    if (ownerError) return NextResponse.json({ error: 'Shift ownership unavailable' }, { status: 503 });
    if (!owner) return NextResponse.json({ error: 'Progress entry not found' }, { status: 404 });

    // If already clocked out, return closed status
    if (entry.clock_out_at) {
      return NextResponse.json({
        closed: true,
        clock_out_at: entry.clock_out_at,
        auto_clocked_out: entry.auto_clocked_out,
        auto_clock_out_reason: entry.auto_clock_out_reason,
      });
    }

    // Load site geofence from apprentice_sites
    const { data: site, error: siteError } = await supabase
      .from('apprentice_sites')
      .select('id, latitude, longitude, radius_meters')
      .eq('id', entry.site_id)
      .maybeSingle();

    if (siteError || !site) {
      return NextResponse.json({ error: 'Site geofence not found' }, { status: 404 });
    }

    // Call update_geofence_state — DB function takes (p_entry_id, p_lat, p_lng)
    // and handles geofence math + auto-clock-out internally.
    const { error: geofenceError } = await supabase.rpc(
      'update_geofence_state',
      {
        p_entry_id: progress_entry_id,
        p_lat: lat,
        p_lng: lng,
      },
    );

    if (geofenceError) {
      logger.error('[Heartbeat] update_geofence_state error:', geofenceError);
      return NextResponse.json({ error: 'Geofence update unavailable' }, { status: 503 });
    }

    // Call auto_clock_out_if_needed — DB function takes only (p_entry_id UUID)
    const { error: autoClockError } = await supabase.rpc('auto_clock_out_if_needed', {
      p_entry_id: progress_entry_id,
    });

    if (autoClockError) {
      logger.error('[Heartbeat] auto_clock_out_if_needed error:', autoClockError);
      return NextResponse.json({ error: 'Shift validation unavailable' }, { status: 503 });
    }

    // Auto-clock-out may close the shift after the geofence RPC. Reload the
    // authoritative final row instead of returning the earlier RPC snapshot.
    // Fallback: reload row
    const { data: updatedEntry, error: reloadError } = await supabase
      .from('progress_entries')
      .select('clock_out_at, auto_clocked_out, auto_clock_out_reason')
      .eq('id', progress_entry_id)
      .maybeSingle();

    if (reloadError || !updatedEntry) {
      return NextResponse.json({ error: 'Failed to reload entry state' }, { status: 500 });
    }

    // Compute within_geofence for response (haversine against loaded site)
    const distance = haversineDistance(lat, lng, site.latitude, site.longitude);
    const withinGeofence = distance <= site.radius_meters;

    return NextResponse.json({
      within_geofence: withinGeofence,
      distance_m: Math.round(distance),
      auto_clocked_out: updatedEntry?.auto_clocked_out || false,
      clock_out_at: updatedEntry?.clock_out_at || null,
      auto_clock_out_reason: updatedEntry?.auto_clock_out_reason || null,
    });
  } catch (error) {
    logger.error('[Heartbeat] Unexpected error', normalizeError(error, 'Heartbeat unexpected error'), getErrorContext(error));
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
export const POST = withApiAudit('/api/timeclock/heartbeat', _POST);
