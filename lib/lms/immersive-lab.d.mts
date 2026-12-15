export type LabEnvironment = 'accounting' | 'business' | 'retail';
export function scenarioEnvironment(simId: string): LabEnvironment | null;
export function projectEnvironment(projectId: string): LabEnvironment;
export const environmentTitles: Record<LabEnvironment, string>;
export function stationPosition(index: number, count: number): [number, number, number];
export type StationModel = 'receiving' | 'invoice' | 'bank' | 'ledger' | 'archive' | 'budget' | 'planning' | 'checkout' | 'staff' | 'payroll' | 'marketing' | 'service' | 'display' | 'safety';
export function scenarioStationModel(stepId: string): StationModel;
export function projectStationModel(projectId: string, stage: 'case' | 'decision' | 'calculations' | 'reason'): StationModel;
export function selectedStation(stations: readonly {id: string}[], requested: string | null): string | null;
