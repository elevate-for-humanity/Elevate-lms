export type LabEnvironment = 'accounting' | 'business' | 'retail';
export function scenarioEnvironment(simId: string): LabEnvironment | null;
export function projectEnvironment(projectId: string): LabEnvironment;
export const environmentTitles: Record<LabEnvironment, string>;
export function stationPosition(index: number, count: number): [number, number, number];
