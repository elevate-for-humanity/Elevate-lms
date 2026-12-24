import 'server-only';

import type { HubOperatorDatabase } from '@/lib/hub-operator/grants';
import type { AvailabilityWindowPayload } from '@/lib/hub-operator/validation';

/**
 * Replace a provider's service links and availability windows with the
 * complete submitted set. Windows are the provider's own weekly schedule;
 * an empty submitted set is valid and leaves the provider with no windows.
 */
export async function syncProviderRelations(
  db: HubOperatorDatabase,
  providerId: string,
  serviceIds: string[],
  windows: AvailabilityWindowPayload[],
): Promise<void> {
  if (serviceIds.length) {
    const { data: services, error } = await db.from('hub_services').select('id').in('id', serviceIds);
    if (error || (services ?? []).length !== new Set(serviceIds).size)
      throw new Error('One or more selected services do not exist.');
  }

  const { error: deleteLinksError } = await db.from('hub_provider_services').delete().eq('provider_id', providerId);
  if (deleteLinksError) throw new Error('Provider services could not be saved.');
  if (serviceIds.length) {
    const { error: insertLinksError } = await db.from('hub_provider_services').insert(
      [...new Set(serviceIds)].map((serviceId) => ({ provider_id: providerId, service_id: serviceId })),
    );
    if (insertLinksError) throw new Error('Provider services could not be saved.');
  }

  const keepIds = windows.map((window) => window.id).filter((id): id is string => Boolean(id));
  let deleteQuery = db.from('hub_availability_windows').delete().eq('provider_id', providerId);
  if (keepIds.length) deleteQuery = deleteQuery.not('id', 'in', `(${keepIds.join(',')})`);
  const { error: deleteWindowsError } = await deleteQuery;
  if (deleteWindowsError) throw new Error('Availability windows could not be saved.');

  for (const window of windows) {
    const row = {
      provider_id: providerId,
      weekday: window.weekday,
      start_time: window.start_time,
      end_time: window.end_time,
      is_active: window.is_active,
    };
    const result = window.id
      ? await db.from('hub_availability_windows').update(row).eq('id', window.id).eq('provider_id', providerId)
      : await db.from('hub_availability_windows').insert(row);
    if (result.error) throw new Error('Availability windows could not be saved.');
  }
}
