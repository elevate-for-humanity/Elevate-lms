// Authored scenario IDs select a learning workspace. Unknown scenarios remain
// in the accessible task form; a catalog entry alone never creates a 3D lab.
const RETAIL_PROJECTS = new Set(['customer','technology','merchandising','promotion','inventory','fulfillment','safety-loss','pricing']);
const SCENARIO_ENVIRONMENTS = {
  'bookkeeping-month-end-lab': 'accounting',
  'business-operations-lab': 'business',
  'cosmetology-salon-client-lab': 'salon',
  'barbering-client-lab': 'barbershop',
  'esthetician-treatment-room-lab': 'treatment',
  'nail-station-lab': 'nail',
  'emt-patient-assessment-lab': 'clinic',
  'cna-resident-care-lab': 'clinic',
  'cdl-pre-trip-inspection-lab': 'workshop',
  'culinary-food-safety-lab': 'workshop',
  'tax-preparation-practice-lab': 'accounting',
  'barber-chemical-texture-lab': 'barbershop',
  'cosmetology-color-formulation-lab': 'salon',
  'esthetician-peel-protocol-lab': 'treatment',
  'nail-gel-system-lab': 'nail',
  'financial-household-money-lab': 'household',
  'hipaa-privacy-scenario-lab': 'clinic',
  'osha-hazard-inspection-lab': 'workshop',
  'welding-weld-booth-lab': 'welding',
  'ai-engineering-workflow-lab': 'engineering',
};
export function scenarioEnvironment(simId) {
  return Object.hasOwn(SCENARIO_ENVIRONMENTS, simId) ? SCENARIO_ENVIRONMENTS[simId] : null;
}
export function projectEnvironment(projectId) {
  return RETAIL_PROJECTS.has(projectId) ? 'retail' : 'business';
}
export const environmentTitles = {
  accounting: 'Accounting office',
  business: 'Business operations office',
  retail: 'Retail store',
  salon: 'Salon consultation and preparation room',
  barbershop: 'Barbershop consultation and tool station',
  treatment: 'Esthetics consultation and treatment room',
  nail: 'Nail-service preparation station',
  household: 'Household financial planning workspace',
  clinic: 'Clinic privacy and records workspace',
  workshop: 'Workplace hazard inspection area',
  welding: 'Weld-booth planning and inspection area',
  engineering: 'AI workflow and verification workspace',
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
  'station-reset':'salon-tools', 'consultation-opening':'salon-chair',
  'skin-vs-strand':'color-bench', 'irritated-scalp':'salon-chair', 'mix-ratio':'color-bench',
  'close-the-visit':'archive', 'tool-processing':'barber-tools', 'consultation':'barber-chair',
  'scalp-finding':'barber-chair', 'razor-prep':'barber-tools', 'price-confirmation':'service',
  'client-record':'archive', 'wax-consultation':'treatment-bed', 'room-turnover':'treatment-tools',
  'mid-service-stop':'treatment-bed', 'lesion-observation':'treatment-bed',
  'station-sanitation':'nail-tools', 'observation-decision':'nail-desk', 'cuticle-care':'nail-desk',
  'consented-charges':'service', 'expired-product':'nail-tools',
  'station-check':'barber-tools', 'analysis-call':'barber-chair', 'new-growth':'barber-chair',
  'strength-selection':'barber-tools', 'application-order':'barber-chair', 'timing-smoothing':'barber-chair',
  'neutralize-verify':'barber-tools',
  'levels-of-lift':'color-bench', 'developer-choice':'color-bench', 'mix-ratio':'color-bench',
  'gray-formula':'color-bench', 'neutralize-tone':'color-bench', 'overlap-call':'salon-chair',
  'bench-check':'salon-tools',
  'intake-screen':'archive', 'acid-selection':'treatment-tools', 'fitzpatrick-call':'treatment-bed',
  'series-plan':'planning', 'timing-neutralize':'treatment-bed', 'homecare-rules':'treatment-bed',
  'system-selection':'nail-desk', 'cure-sequence':'nail-tools', 'lamp-mismatch':'nail-tools',
  'efile-control':'nail-desk', 'removal-call':'nail-desk', 'product-shelf':'nail-tools',
  'scene-sizeup':'clinic-records', 'primary-order':'treatment-bed', 'gcs-score':'verification-board',
  'shock-read':'clinic-records', 'transport-call':'service',
  'call-light':'service', 'change-report':'clinic-records', 'io-math':'ledger',
  'dignity-care':'treatment-bed', 'room-round':'safety-board',
  'engine-compartment':'guarded-machine', 'air-brake-test':'verification-board',
  'brake-call':'safety-board', 'coupling-check':'hazard-storage', 'light-check':'safety-board',
  'walk-in-check':'hazard-storage', 'danger-zone':'chemical-bench', 'cooling-math':'verification-board',
  'cook-temp':'chemical-bench', 'allergen-ticket':'service',
  'due-diligence':'clinic-records', 'se-tax':'ledger', 'ghost-request':'secure-terminal',
  'reject-fix':'secure-terminal',
  'budget-leftover':'budget', 'gross-vs-takehome':'payroll', 'net-worth':'ledger',
  'emergency-fund':'bank', 'scam-call':'secure-terminal', 'debt-order':'planning',
  'unverified-caller':'clinic-records', 'minimum-necessary-billing':'clinic-records',
  'treatment-exception':'clinic-records', 'workspace-check':'clinic-records',
  'wrong-recipient':'secure-terminal', 'phishing-email':'secure-terminal',
  'supply-room-walkthrough':'hazard-storage', 'report-order':'safety-board',
  'solvent-controls':'chemical-bench', 'ppe-judgment':'ppe-rack', 'missing-guard':'guarded-machine',
  'packing-area-check':'hazard-storage', 'ppe-booth-check':'welding-booth',
  'hot-work-call':'welding-booth', 'machine-setup':'welding-machine', 'diagonal-check':'weld-coupon',
  'bead-reading':'weld-coupon', 'coupon-inspection':'weld-coupon', 'crack-disposition':'weld-coupon',
  'narrow-ai':'ai-terminal', 'structured-prompt':'ai-terminal', 'test-set-math':'verification-board',
  'verify-output':'verification-board', 'never-paste':'secure-terminal', 'api-key':'secure-terminal',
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
