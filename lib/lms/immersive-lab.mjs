// Select an original environment only for the existing business activities.
const RETAIL_PROJECTS = new Set(['customer','technology','merchandising','promotion','inventory','fulfillment','safety-loss','pricing']);
export function scenarioEnvironment(simId) {
  if (simId === 'bookkeeping-month-end-lab') return 'accounting';
  if (simId === 'business-operations-lab') return 'business';
  return null;
}
export function projectEnvironment(projectId) {
  return RETAIL_PROJECTS.has(projectId) ? 'retail' : 'business';
}
export const environmentTitles = {
  accounting: 'Accounting office',
  business: 'Business operations office',
  retail: 'Retail store',
};
export function stationPosition(index, count) {
  const columns = Math.min(3, Math.max(1, count));
  const rows = Math.ceil(count / columns);
  return [(index % columns - (columns - 1) / 2) * 3.8, 0, (Math.floor(index / columns) - (rows - 1) / 2) * 3.8];
}

// Select by stable authored IDs, not by answer content or correctness.
const SCENARIO_MODELS = {
  'equipment-entry':'receiving', 'credit-sale-entry':'invoice', 'bank-rec':'bank',
  'service-charge':'bank', 'trial-balance-limits':'ledger', 'file-check':'archive',
  'cost-classification':'budget', 'break-even':'planning', 'margin-vs-markup':'checkout',
  'discount-effect':'checkout', 'profitable-no-cash':'bank', 'working-capital-reading':'ledger',
};
const PROJECT_MODELS = {
  venture:'planning', ownership:'staff', 'plan-rights':'archive', research:'planning',
  marketing:'marketing', customer:'service', technology:'checkout',
  merchandising:'display', promotion:'display', inventory:'receiving',
  fulfillment:'receiving', 'safety-loss':'safety', pricing:'checkout', profit:'ledger',
  'break-even':'staff', cash:'bank', roi:'receiving', funding:'budget',
  leadership:'staff', capstone:'planning',
};
const has = (object,key) => Object.prototype.hasOwnProperty.call(object,key);
export function scenarioStationModel(stepId) {
  return has(SCENARIO_MODELS,stepId) ? SCENARIO_MODELS[stepId] : 'ledger';
}
export function projectStationModel(projectId,stage) {
  if (stage === 'reason') return 'archive';
  if (stage === 'calculations' && projectId !== 'inventory' && projectId !== 'pricing') return 'ledger';
  return has(PROJECT_MODELS,projectId) ? PROJECT_MODELS[projectId] : 'planning';
}
export function selectedStation(stations,requested) {
  return stations.some(station => station.id === requested) ? requested : stations[0]?.id ?? null;
}

// Fit the room's enclosing sphere into the smaller camera FOV. Portrait
// viewports lose horizontal FOV; a fixed camera clips the outer stations.
export function workspaceCameraDistance(width, depth, aspect, verticalFov = 46) {
  const radius = Math.hypot(width / 2, depth / 2, 1.6);
  const halfVertical = verticalFov * Math.PI / 360;
  const halfHorizontal = Math.atan(Math.tan(halfVertical) * Math.max(0.1, aspect));
  return Math.max(4, radius / Math.sin(Math.min(halfVertical, halfHorizontal)) * 1.08);
}

// Three's renderer requires WebGL2. Canvas fallback children are not visible
// when the browser supports HTML canvas but cannot create a WebGL context.
// Probe only on explicit opt-in, never at SSR or while using the 2D workbook.
// Release the temporary context immediately; the actual scene owns its GPU.
export function canRenderWorkspace(createCanvas = () => document.createElement('canvas')) {
  try {
    const context = createCanvas().getContext('webgl2', { alpha: true, antialias: true });
    if (!context || context.isContextLost()) return false;
    // WEBGL_lose_context is optional. A missing/blocked release extension
    // does not mean the rendering context itself is unavailable.
    try {
      context.getExtension('WEBGL_lose_context')?.loseContext();
    } catch {
      // Drop the detached canvas even when explicit loss is unavailable.
    }
    return true;
  } catch {
    return false;
  }
}
