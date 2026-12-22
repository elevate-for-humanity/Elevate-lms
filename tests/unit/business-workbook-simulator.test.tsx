import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
vi.mock('@/components/lms/BusinessStation3D', () => ({
  default: (props: { movedUnits: number; onMove: (units: number) => void }) => (
    <button onClick={() => props.onMove(props.movedUnits + 1)}>3D source block</button>
  ),
}));
import BusinessWorkbookSimulator from '@/components/lms/BusinessWorkbookSimulator';
afterEach(cleanup);
const defaults = { workbookSlug: 'intuit-bookkeeping-guided-practice', sectionNumber: 3 };
function complete() {
  for (let i = 0; i < 6; i++)
    fireEvent.click(screen.getByRole('button', { name: 'Transfer one block' }));
  fireEvent.change(screen.getByLabelText('Ending cash ($)'), { target: { value: '700' } });
  fireEvent.change(screen.getByLabelText('Ending supplies asset ($)'), {
    target: { value: '300' },
  });
  fireEvent.change(screen.getByLabelText('Explain the accounts and source evidence'), {
    target: {
      value:
        'The supplier receipt supports an asset exchange: debit Supplies and credit Cash for $300.',
    },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Check accounting practice' }));
}
describe('bookkeeping transfer workbook practice', () => {
  it('uses keyboard transfer controls, checks the source case and confirms only a successful existing workbook save', async () => {
    const record = vi.fn().mockResolvedValue(true);
    render(<BusinessWorkbookSimulator {...defaults} onRecord={record} />);
    expect(
      screen.getByRole('button', { name: 'Add accounting attempt to workbook' }),
    ).toBeDisabled();
    complete();
    expect(screen.getByText('Your transfer and figures match this fictional case.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Add accounting attempt to workbook' }));
    await waitFor(() =>
      expect(screen.getByText('Accounting attempt saved in your workbook.')).toBeTruthy(),
    );
    expect(record).toHaveBeenCalledWith(expect.stringContaining('Ending cash ($): 700'));
    expect(record).toHaveBeenCalledWith(
      expect.stringContaining('no financial posting, course grade, hours or instructor approval'),
    );
  });
  it('connects the 3D source-block action to the same transfer and invalidates checked evidence when changed', async () => {
    render(<BusinessWorkbookSimulator {...defaults} onRecord={vi.fn()} />);
    complete();
    fireEvent.click(screen.getByRole('button', { name: 'Explore accounting model in 3D' }));
    fireEvent.click(await screen.findByRole('button', { name: '3D source block' }));
    expect(screen.getByText('Cash: 13 blocks. Supplies: 7 blocks.')).toBeTruthy();
    expect(screen.queryByText('Your transfer and figures match this fictional case.')).toBeNull();
    expect(
      screen.getByRole('button', { name: 'Add accounting attempt to workbook' }),
    ).toBeDisabled();
  });
  it('retains in-progress answers across hidden slides, while unmounting the GPU view', () => {
    const view = render(<BusinessWorkbookSimulator {...defaults} visible />);
    complete();
    view.rerender(<BusinessWorkbookSimulator {...defaults} visible={false} />);
    expect(screen.queryByRole('heading')).toBeNull();
    view.rerender(<BusinessWorkbookSimulator {...defaults} visible />);
    expect(screen.getByLabelText('Ending cash ($)')).toHaveValue(700);
    expect(screen.getByText('Your transfer and figures match this fictional case.')).toBeTruthy();
  });
  it('does not write from staff preview or claim success after rejected storage', async () => {
    const record = vi.fn().mockResolvedValue(false);
    const view = render(<BusinessWorkbookSimulator {...defaults} readOnly onRecord={record} />);
    complete();
    expect(
      screen.getByRole('button', { name: 'Add accounting attempt to workbook' }),
    ).toBeDisabled();
    expect(record).not.toHaveBeenCalled();
    view.rerender(<BusinessWorkbookSimulator {...defaults} onRecord={record} />);
    fireEvent.click(screen.getByRole('button', { name: 'Add accounting attempt to workbook' }));
    await waitFor(() =>
      expect(screen.getByText(/Accounting attempt could not be saved/)).toBeTruthy(),
    );
    expect(screen.queryByText('Accounting attempt saved in your workbook.')).toBeNull();
  });
  it('resets draft state when entering a different chapter and renders nothing for unsupported chapters', () => {
    const view = render(<BusinessWorkbookSimulator {...defaults} />);
    complete();
    view.rerender(<BusinessWorkbookSimulator {...defaults} sectionNumber={6} />);
    expect(screen.getByLabelText('Remaining receivable ($)')).toHaveValue(null);
    expect(screen.getByText('Receivable: 19 blocks. Cash: 0 blocks.')).toBeTruthy();
    view.rerender(<BusinessWorkbookSimulator {...defaults} sectionNumber={1} />);
    expect(screen.queryByRole('heading')).toBeNull();
  });
  it('blocks duplicate saves and all model changes while the exact attempt is saving', async () => {
    let done: (saved: boolean) => void = () => {};
    const record = vi.fn(
      () =>
        new Promise<boolean>((resolve) => {
          done = resolve;
        }),
    );
    render(<BusinessWorkbookSimulator {...defaults} onRecord={record} />);
    complete();
    const save = screen.getByRole('button', { name: 'Add accounting attempt to workbook' });
    fireEvent.click(save);
    fireEvent.click(save);
    expect(record).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Transfer one block' })).toBeDisabled();
    expect(screen.getByLabelText('Ending cash ($)')).toBeDisabled();
    done(true);
    await waitFor(() => expect(save).not.toBeDisabled());
  });
});
