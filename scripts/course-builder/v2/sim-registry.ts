/**
 * scripts/course-builder/v2/sim-registry.ts
 *
 * Resolves a v2 lesson's `{ simulator, simId }` reference to the full
 * authored simulation configuration that must be merged into the lesson's
 * `content_json.experience.simulation` — the slot the learner interactions
 * API surfaces as the `${lessonSlug}-simulation` interaction and scores
 * server-side. V2 apply scripts import `resolveSimulation` from here so a
 * lesson package only ever names a simId, never copies a config.
 */

import { SCENARIO_SIMULATIONS } from '../../../lib/lms/simulations/index';
import { BEAUTY_STATION_SIMULATIONS } from '../../../lib/lms/simulations/beauty-station-configs';
import { EPA608_MANIFOLD_GAUGE_SIMULATION } from '../../../lib/lms/manifold-gauge-simulation';

export function resolveSimulation(
  simulator: string,
  simId: string,
): Record<string, unknown> {
  if (simulator === 'scenario-sim') {
    const config = SCENARIO_SIMULATIONS[simId];
    if (!config) throw new Error(`Unknown scenario simulation: ${simId}`);
    return config as unknown as Record<string, unknown>;
  }
  if (simulator === 'beauty-station-3d') {
    const config = BEAUTY_STATION_SIMULATIONS[simId];
    if (!config) throw new Error(`Unknown beauty station simulation: ${simId}`);
    return config as unknown as Record<string, unknown>;
  }
  if (simulator === 'manifold-gauge-charging') {
    return EPA608_MANIFOLD_GAUGE_SIMULATION as unknown as Record<string, unknown>;
  }
  throw new Error(`Unsupported simulator key for v2 packages: ${simulator}`);
}
