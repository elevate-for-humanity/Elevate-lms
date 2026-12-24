/**
 * lib/lms/simulations/index.ts
 *
 * Index of the scenario simulations built on the generic engine
 * (lib/lms/scenario-simulation.ts), keyed by simId. The apply script
 * (scripts/apply-scenario-simulation.ts) resolves configs from here; each
 * new scenario sim registers its config in this map and in
 * lib/simulations/registry.ts.
 */
import type { ScenarioSimulationConfig } from '@/lib/lms/scenario-simulation';
import { WELDING_WELD_BOOTH_SIMULATION } from './welding-simulation';
import { COSMETOLOGY_SALON_CLIENT_SIMULATION } from './cosmetology-simulation';
import { BARBERING_CLIENT_LAB_SIMULATION } from './barbering-simulation';
import { HIPAA_PRIVACY_SCENARIO_SIMULATION } from './hipaa-simulation';
import { OSHA_HAZARD_INSPECTION_SIMULATION } from './osha-simulation';
import { BUSINESS_OPERATIONS_SIMULATION } from './business-simulation';
import { BOOKKEEPING_MONTH_END_SIMULATION } from './bookkeeping-simulation';
import { ESTHETICIAN_TREATMENT_ROOM_SIMULATION } from './esthetician-simulation';
import { NAIL_STATION_SIMULATION } from './nail-simulation';
import { FINANCIAL_HOUSEHOLD_SIMULATION } from './financial-simulation';
import { AI_ENGINEERING_WORKFLOW_SIMULATION } from './ai-engineering-simulation';
import { BARBER_CHEMICAL_TEXTURE_SIMULATION } from './barber-chemical-texture-simulation';
import { COSMETOLOGY_COLOR_FORMULATION_SIMULATION } from './cosmetology-color-formulation-simulation';
import { ESTHETICIAN_PEEL_PROTOCOL_SIMULATION } from './esthetician-peel-protocol-simulation';
import { NAIL_GEL_SYSTEM_SIMULATION } from './nail-gel-system-simulation';
import { EMT_PATIENT_ASSESSMENT_SIMULATION } from './emt-patient-assessment-simulation';
import { CNA_RESIDENT_CARE_SIMULATION } from './cna-resident-care-simulation';
import { CDL_PRE_TRIP_INSPECTION_SIMULATION } from './cdl-pre-trip-inspection-simulation';
import { CULINARY_FOOD_SAFETY_SIMULATION } from './culinary-food-safety-simulation';
import { TAX_PREPARATION_PRACTICE_SIMULATION } from './tax-preparation-practice-simulation';

export const SCENARIO_SIMULATIONS: Record<string, ScenarioSimulationConfig> = {
  [WELDING_WELD_BOOTH_SIMULATION.simId]: WELDING_WELD_BOOTH_SIMULATION,
  [COSMETOLOGY_SALON_CLIENT_SIMULATION.simId]: COSMETOLOGY_SALON_CLIENT_SIMULATION,
  [BARBERING_CLIENT_LAB_SIMULATION.simId]: BARBERING_CLIENT_LAB_SIMULATION,
  [HIPAA_PRIVACY_SCENARIO_SIMULATION.simId]: HIPAA_PRIVACY_SCENARIO_SIMULATION,
  [OSHA_HAZARD_INSPECTION_SIMULATION.simId]: OSHA_HAZARD_INSPECTION_SIMULATION,
  [BUSINESS_OPERATIONS_SIMULATION.simId]: BUSINESS_OPERATIONS_SIMULATION,
  [BOOKKEEPING_MONTH_END_SIMULATION.simId]: BOOKKEEPING_MONTH_END_SIMULATION,
  [ESTHETICIAN_TREATMENT_ROOM_SIMULATION.simId]: ESTHETICIAN_TREATMENT_ROOM_SIMULATION,
  [NAIL_STATION_SIMULATION.simId]: NAIL_STATION_SIMULATION,
  [FINANCIAL_HOUSEHOLD_SIMULATION.simId]: FINANCIAL_HOUSEHOLD_SIMULATION,
  [AI_ENGINEERING_WORKFLOW_SIMULATION.simId]: AI_ENGINEERING_WORKFLOW_SIMULATION,
  [BARBER_CHEMICAL_TEXTURE_SIMULATION.simId]: BARBER_CHEMICAL_TEXTURE_SIMULATION,
  [COSMETOLOGY_COLOR_FORMULATION_SIMULATION.simId]: COSMETOLOGY_COLOR_FORMULATION_SIMULATION,
  [ESTHETICIAN_PEEL_PROTOCOL_SIMULATION.simId]: ESTHETICIAN_PEEL_PROTOCOL_SIMULATION,
  [NAIL_GEL_SYSTEM_SIMULATION.simId]: NAIL_GEL_SYSTEM_SIMULATION,
  [EMT_PATIENT_ASSESSMENT_SIMULATION.simId]: EMT_PATIENT_ASSESSMENT_SIMULATION,
  [CNA_RESIDENT_CARE_SIMULATION.simId]: CNA_RESIDENT_CARE_SIMULATION,
  [CDL_PRE_TRIP_INSPECTION_SIMULATION.simId]: CDL_PRE_TRIP_INSPECTION_SIMULATION,
  [CULINARY_FOOD_SAFETY_SIMULATION.simId]: CULINARY_FOOD_SAFETY_SIMULATION,
  [TAX_PREPARATION_PRACTICE_SIMULATION.simId]: TAX_PREPARATION_PRACTICE_SIMULATION,
};

export function getScenarioSimulation(simId: string): ScenarioSimulationConfig | null {
  return SCENARIO_SIMULATIONS[simId] ?? null;
}
