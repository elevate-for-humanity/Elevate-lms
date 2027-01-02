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
  'admin-assistant-office-lab': 'business',
  'automotive-diagnostic-bay-lab': 'workshop',
  'billing-claims-workstation-lab': 'accounting',
  'building-maintenance-rounds-lab': 'workshop',
  'career-readiness-lab': 'business',
  'chw-field-lab': 'clinic',
  'customer-service-desk-lab': 'business',
  'cybersecurity-soc-lab': 'engineering',
  'data-analytics-lab': 'engineering',
  'dental-assistant-operatory-lab': 'clinic',
  'diesel-diagnostics-lab': 'workshop',
  'dsp-support-lab': 'clinic',
  'ekg-12lead-recording-lab': 'clinic',
  'electrical-service-lab': 'workshop',
  'first-aid-response-lab': 'clinic',
  'forklift-yard-lab': 'workshop',
  'insurance-needs-lab': 'business',
  'intro-trades-lab': 'workshop',
  'it-support-ticket-lab': 'engineering',
  'life-coach-session-lab': 'business',
  'manufacturing-production-lab': 'workshop',
  'medical-assistant-clinic-lab': 'clinic',
  'nrf-retail-lab': 'retail',
  'pct-care-round-lab': 'clinic',
  'peer-recovery-jri-support-lab': 'clinic',
  'peer-recovery-session-lab': 'clinic',
  'pharmacy-technician-fill-lab': 'clinic',
  'phlebotomy-cpt-practicum-lab': 'clinic',
  'phlebotomy-draw-lab': 'clinic',
  'plumbing-service-lab': 'workshop',
  'real-estate-transaction-lab': 'business',
  'reentry-navigation-lab': 'business',
  'solar-install-lab': 'workshop',
  'tax-practice-office-lab': 'accounting',
  'web-dev-ship-lab': 'engineering',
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
  'levels-of-lift':'color-bench', 'developer-choice':'color-bench',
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
  'inbox-triage':'receiving', 'confidentiality-call':'secure-terminal', 'meeting-cost':'budget',
  'scheduling-call':'planning', 'packet-round':'archive', 'phone-call':'service',
  'bay-safety-check':'safety-board', 'dtc-strategy':'verification-board', 'micrometer-reading':'verification-board',
  'brake-rotor-call':'guarded-machine', 'electrical-round':'guarded-machine', 'refrigerant-call':'chemical-bench',
  'repair-order-call':'invoice',
  'claim-scrub':'invoice', 'eob-balance':'ledger', 'denial-root-cause':'invoice',
  'eligibility-prior-auth':'clinic-records', 'compliance-round':'archive', 'upcoding-pressure':'secure-terminal',
  'plant-walk':'hazard-storage', 'fire-door-call':'safety-board', 'workorder-math':'ledger',
  'prioritise-call':'planning', 'pm-round':'guarded-machine', 'handover-note':'archive',
  'portfolio-round':'archive', 'integrity-call':'secure-terminal', 'offer-math':'budget',
  'interview-call':'staff', 'first90-round':'planning', 'thankyou-call':'service',
  'visit-findings':'clinic-records', 'bmi-screen':'verification-board', 'scope-call':'service',
  'followup-round':'clinic-records', 'resource-call':'planning',
  'queue-triage':'service', 'verification-call':'secure-terminal', 'refund-math':'checkout',
  'deescalation-call':'service', 'log-round':'archive', 'social-call':'marketing',
  'alert-triage':'secure-terminal', 'containment-call':'secure-terminal', 'scope-math':'verification-board',
  'caller-call':'secure-terminal', 'evidence-round':'archive', 'report-call':'archive',
  'data-quality':'verification-board', 'completion-rate':'ledger', 'chart-call':'verification-board',
  'weighted-average':'ledger', 'interpretation-round':'planning',
  'xray-call':'verification-board', 'alginate-mix':'chemical-bench', 'tray-setup':'treatment-tools',
  'patient-findings':'clinic-records', 'chart-close':'archive',
  'bay-check':'safety-board', 'nostart-call':'guarded-machine', 'voltage-drop':'verification-board',
  'emissions-call':'chemical-bench', 'charging-round':'guarded-machine', 'estimate-call':'invoice',
  'morning-round':'clinic-records', 'disclosure-call':'secure-terminal', 'med-pass':'treatment-bed',
  'door-call':'safety-board', 'home-round':'service', 'shift-note':'archive',
  'placement-round':'treatment-bed', 'heart-rate-300':'verification-board', 'artifact-diagnosis':'verification-board',
  'prep-round':'treatment-tools', 'lead-reversal-call':'verification-board', 'chest-pain-escalation':'service',
  'panel-check':'guarded-machine', 'lockout-call':'safety-board', 'load-calc':'verification-board',
  'roughin-round':'guarded-machine', 'test-call':'verification-board', 'invoice-call':'invoice',
  'scene-check':'safety-board', 'tourniquet-call':'treatment-bed', 'compression-rate':'verification-board',
  'aed-call':'treatment-bed', 'recognition-round':'clinic-records', 'handover':'service',
  'pre-operation-round':'guarded-machine', 'inspection-decision':'safety-board', 'capacity-at-load-center':'verification-board',
  'load-call':'guarded-machine', 'travel-call':'hazard-storage', 'personnel-call':'safety-board',
  'parking-call':'guarded-machine',
  'fact-find':'archive', 'needs-calc':'budget', 'replacement-call':'planning',
  'application-call':'invoice', 'file-round':'archive', 'complaint-call':'service',
  'shop-round':'hazard-storage', 'guard-call':'guarded-machine', 'tape-math':'verification-board',
  'ppe-call':'ppe-rack', 'quality-round':'verification-board', 'career-call':'planning',
  'ticket-triage':'secure-terminal', 'password-call':'secure-terminal', 'subnet-math':'verification-board',
  'phish-response':'secure-terminal', 'troubleshoot-round':'ai-terminal', 'close-ticket':'archive',
  'session-screen':'planning', 'crisis-call':'service', 'practice-math':'budget',
  'dual-role-call':'staff', 'notes-round':'archive', 'goal-call':'planning',
  'station-safety-check':'safety-board', 'blueprint-call':'planning', 'tolerance-max':'verification-board',
  'defect-triage':'guarded-machine', 'materials-tools-round':'hazard-storage', 'jam-call':'guarded-machine',
  'handoff-call':'archive',
  'waiting-room':'service', 'temp-convert':'verification-board', 'injection-call':'treatment-bed',
  'specimen-call':'clinic-records', 'checkout-round':'checkout', 'vitals-call':'verification-board',
  'floor-round':'display', 'theft-call':'safety-board', 'till-math':'checkout',
  'signage-call':'display', 'service-round':'service', 'close-call':'checkout',
  'vital-signs-round':'verification-board', 'isolation-precautions':'ppe-rack', 'io-net':'ledger',
  'fall-risk-transfer':'safety-board', 'feeding-aspiration':'treatment-bed', 'specimen-catheter-ostomy-round':'clinic-records',
  'is-and-is-not':'planning', 'resource-connection':'service', 'medical-advice-scope':'clinic-records',
  'weekly-checkin-minutes':'ledger',
  'boundaries-round':'planning', 'mi-oars-response':'service', 'progress-note':'clinic-records',
  'billable-units':'ledger', 'duty-to-warn':'secure-terminal', 'group-and-resources-round':'planning',
  'queue-screen':'service', 'days-supply':'ledger', 'counselling-handoff':'service',
  'controlled-call':'secure-terminal', 'storage-round':'hazard-storage', 'final-check':'verification-board',
  'hemolysis-round':'clinic-records', 'blood-culture-collection':'treatment-bed', 'gtt-timing':'verification-board',
  'syncope-response':'treatment-bed', 'rejection-round':'archive', 'iv-arm-site':'treatment-bed',
  'order-screen':'clinic-records', 'identification-call':'secure-terminal', 'order-of-draw':'treatment-tools',
  'peds-volume':'verification-board', 'technique-round':'treatment-bed', 'labelling-call':'archive',
  'heater-check':'guarded-machine', 'gas-call':'chemical-bench', 'fixture-units':'ledger',
  'dwv-round':'hazard-storage', 'pressure-test':'verification-board',
  'disclosure-screen':'archive', 'steering-call':'secure-terminal', 'closing-math':'ledger',
  'dual-agency-call':'staff', 'earnest-round':'bank', 'commission-call':'verification-board',
  'first-week':'planning', 'consent-call':'secure-terminal', 'timeline-math':'ledger',
  'plan-ownership-call':'planning', 'navigation-round':'service', 'setback-call':'planning',
  'site-assessment':'planning', 'fall-call':'ppe-rack', 'string-sizing':'verification-board',
  'mount-round':'guarded-machine', 'shock-call':'safety-board',
  'se-computation':'ledger', 'omission-call':'secure-terminal', 'credit-call':'budget',
  'security-round':'secure-terminal', 'reject-call':'archive',
  'review-round':'ai-terminal', 'secrets-call':'secure-terminal', 'perf-math':'verification-board',
  'prod-change-call':'ai-terminal', 'test-round':'verification-board', 'rollback-call':'archive',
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
