export const serviceLesson = 'a605aae6-9e8f-48aa-bd47-d686059f2a9f';
export const systems = ['split', 'furnace', 'heatPump'] as const;
export type Equipment = (typeof systems)[number];
export const titles = {
  split: 'Residential split system',
  furnace: 'Gas furnace',
  heatPump: 'Heat pump',
};
export const toolNames = {
  eyes: 'Visual inspection',
  meter: 'Electrical meter',
  gauges: 'Manifold gauges',
};
export const locations: Record<Equipment, string[]> = {
  split: ['filter', 'blower', 'contactor', 'ports', 'coil'],
  furnace: ['filter', 'blower', 'board', 'inducer', 'sensor'],
  heatPump: ['filter', 'blower', 'valve', 'ports', 'coil'],
};
export const labels: Record<string, string> = {
  filter: 'Return filter',
  blower: 'Indoor blower',
  contactor: 'Contactor',
  ports: 'Service ports',
  coil: 'Outdoor coil',
  board: 'Control board',
  inducer: 'Inducer',
  sensor: 'Flame signal',
  valve: 'Reversing valve',
};
export const tools: Record<string, keyof typeof toolNames> = {
  filter: 'eyes',
  blower: 'meter',
  contactor: 'meter',
  ports: 'gauges',
  coil: 'eyes',
  board: 'eyes',
  inducer: 'meter',
  sensor: 'meter',
  valve: 'meter',
};
export const instructions: Record<string, string> = {
  filter:
    'Inspect the filter face. Compare a visible obstruction with the blower reading before blaming the refrigerant circuit.',
  blower:
    'Choose the electrical meter. Compare the simulated motor current with the call for airflow and the filter condition.',
  contactor:
    'Read the recorded control signal on the virtual meter. A demand signal alone cannot confirm a working output.',
  ports:
    'Select the manifold. Compare the two simulated pressures with the reference for this exact case.',
  coil: 'Inspect the outdoor coil face. Obstructed outdoor airflow can change the high-side reading.',
  board:
    'Look for the stage at which the controller stopped. A status message is evidence, not a complete diagnosis.',
  inducer:
    'Check the simulated inducer current against the board’s demand. Distinguish a missing command from a missing response.',
  sensor:
    'Compare the recorded flame signal with the board history. Escalate a flame-proving fault for qualified review.',
  valve:
    'Compare the simulated reversing command with the reported mode and pressure trend. Avoid diagnosing the valve body from one reading.',
};
export type Reading = { point: string; tool: keyof typeof toolNames; value: string };
export type CallResult = {
  safety: number;
  diagnosis: number;
  efficiency: number;
  evidence: number;
  score: number;
  passed: boolean;
  feedback: string;
  selection: string;
};
export type CallView = {
  revision: number;
  attempts: number;
  ticket?: string;
  readings: Reading[];
  choices: string[];
  result?: CallResult;
  best?: number;
};
