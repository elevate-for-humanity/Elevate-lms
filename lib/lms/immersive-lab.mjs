// Select an original environment only for the existing business activities.
const RETAIL_PROJECTS = new Set(['customer','technology','merchandising','promotion','inventory','fulfillment','safety-loss']);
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
