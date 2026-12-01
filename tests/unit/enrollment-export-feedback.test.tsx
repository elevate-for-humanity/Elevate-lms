import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
const state = vi.hoisted(() => ({ exportCSV: vi.fn(), createURL: vi.fn(), revokeURL: vi.fn() }));
vi.mock('@/apps/admin/app/reports/actions', () => ({ exportEnrollmentCSV: state.exportCSV }));
import ExportButton from '@/apps/admin/app/reports/enrollment/ExportButton';
beforeEach(() => {
  vi.clearAllMocks();state.exportCSV.mockResolvedValue('student,program\n');state.createURL.mockReturnValue('blob:export-test');
  vi.stubGlobal('URL', class extends URL { static createObjectURL = state.createURL; static revokeObjectURL = state.revokeURL; });
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
});
afterEach(() => { vi.restoreAllMocks();vi.unstubAllGlobals(); });
it('announces export failure and permits a successful retry without stale errors', async () => {
  state.exportCSV.mockRejectedValueOnce(new Error('provider unavailable'));
  render(<ExportButton />);fireEvent.click(screen.getByRole('button', { name: 'Export CSV' }));
  const error = await screen.findByRole('alert');expect(error.textContent).toContain('could not be exported');
  expect(screen.getByRole('button', { name: 'Export CSV' })).toHaveAttribute('aria-describedby', error.id);
  expect(screen.getByRole('button', { name: 'Export CSV' })).toBeEnabled();
  fireEvent.click(screen.getByRole('button', { name: 'Export CSV' }));
  await waitFor(() => expect(state.revokeURL).toHaveBeenCalledWith('blob:export-test'));
  expect(screen.queryByRole('alert')).toBeNull();expect(state.exportCSV).toHaveBeenCalledTimes(2);
});
it('keeps the export disabled while the server action is pending', async () => {
  let finish: (csv: string) => void = () => undefined;
  state.exportCSV.mockReturnValue(new Promise<string>(resolve => { finish = resolve; }));
  render(<ExportButton />);fireEvent.click(screen.getByRole('button', { name: 'Export CSV' }));
  expect(screen.getByRole('button', { name: 'Exporting...' })).toBeDisabled();
  finish('student,program\n');
  await waitFor(() => expect(screen.getByRole('button', { name: 'Export CSV' })).toBeEnabled());
});
