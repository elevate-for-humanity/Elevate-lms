import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import BeautyWorkbookSimulator from '@/components/lms/BeautyWorkbookSimulator';
import { BEAUTY_PRACTICE_TARGETS } from '@/lib/lms/beauty-workbook-practice';
const model = vi.hoisted(() => ({ fail: false }));
vi.mock('@/components/lms/WorkbookNarration', () => ({ default: () => null }));
vi.mock('@/components/lms/WorkbookStation3D', () => ({
  default: ({
    onSelectPoint,
    variant,
  }: {
    onSelectPoint: (id: string) => void;
    variant: keyof typeof BEAUTY_PRACTICE_TARGETS;
  }) => {
    if (model.fail) throw new Error('WebGL unavailable');
    return (
      <div data-testid="3d-scene">
        {BEAUTY_PRACTICE_TARGETS[variant].map((point) => (
          <button key={point.id} type="button" onClick={() => onSelectPoint(point.id)}>
            3D target {point.id}
          </button>
        ))}
      </div>
    );
  },
}));
afterEach(() => {
  cleanup();
  model.fail = false;
  vi.restoreAllMocks();
});
const slug = 'prestige-elevation-nail-technology';
function answer() {
  fireEvent.click(screen.getByRole('button', { name: 'Used tool container' }));
  fireEvent.click(
    screen.getByLabelText('Separate it and follow approved cleaning and disinfection'),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Check area and decision' }));
  fireEvent.change(
    screen.getByRole('textbox', {
      name: 'My practice explanation and plan (at least 20 characters)',
    }),
    {
      target: {
        value:
          'Separate used implements, clean then disinfect compatible items according to the label, and ask the trainer to inspect the station.',
      },
    },
  );
}

describe('beauty practice 3D, assignment and save flow', () => {
  it('requires both the target and safe decision before saving the explanation', async () => {
    const onRecord = vi.fn().mockResolvedValue(true);
    render(<BeautyWorkbookSimulator slug={slug} sectionNumber={1} onRecord={onRecord} />);
    const save = screen.getByRole('button', { name: 'Save practice summary to workbook' });
    expect(save).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Clean tool tray' }));
    fireEvent.click(
      screen.getByLabelText('Separate it and follow approved cleaning and disinfection'),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Check area and decision' }));
    expect(screen.getByText(/Recheck the selected area/)).toBeInTheDocument();
    expect(save).toBeDisabled();
    answer();
    expect(save).not.toBeDisabled();
    fireEvent.click(save);
    await screen.findByText('Practice summary saved in your workbook.');
    expect(onRecord).toHaveBeenCalledTimes(1);
    expect(onRecord.mock.calls[0][0]).toContain('Earlier incorrect checks: 1');
    expect(onRecord.mock.calls[0][0]).toContain('My response: Separate used implements');
    expect(onRecord.mock.calls[0][0]).toContain(
      'no workplace hours, practical sign-off or credential awarded',
    );
  });

  it('uses the actual model selection to satisfy the same target requirement', async () => {
    render(<BeautyWorkbookSimulator slug={slug} sectionNumber={1} />);
    fireEvent.click(await screen.findByRole('button', { name: '3D target used' }));
    expect(screen.getByRole('button', { name: 'Used tool container' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    fireEvent.click(
      screen.getByLabelText('Separate it and follow approved cleaning and disinfection'),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Check area and decision' }));
    expect(screen.getByText(/Correct area and decision/)).toBeInTheDocument();
  });

  it('retains accessible practice and reports failed saves without losing the response', async () => {
    model.fail = true;
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const onRecord = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    render(<BeautyWorkbookSimulator slug={slug} sectionNumber={1} onRecord={onRecord} />);
    await screen.findByText(/The 3D view could not load/);
    answer();
    fireEvent.click(screen.getByRole('button', { name: 'Save practice summary to workbook' }));
    await screen.findByText(/The practice summary was not saved/);
    expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toContain(
      'Separate used implements',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Save practice summary to workbook' }));
    await screen.findByText('Practice summary saved in your workbook.');
  });

  it('keeps local answers across hidden slides, releases the model, and resets on chapter change', async () => {
    const view = render(<BeautyWorkbookSimulator slug={slug} sectionNumber={1} />);
    answer();
    await screen.findByTestId('3d-scene');
    view.rerender(<BeautyWorkbookSimulator slug={slug} sectionNumber={1} visible={false} />);
    expect(screen.queryByTestId('3d-scene')).not.toBeInTheDocument();
    view.rerender(<BeautyWorkbookSimulator slug={slug} sectionNumber={1} visible />);
    expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toContain(
      'Separate used implements',
    );
    view.rerender(<BeautyWorkbookSimulator slug={slug} sectionNumber={2} />);
    expect(screen.getByRole('textbox')).toHaveValue('');
    expect(screen.getByRole('button', { name: 'Check area and decision' })).toBeDisabled();
  });

  it('locks concurrent saves and edits until the exact submitted snapshot finishes', async () => {
    let resolveSave!: (value: boolean) => void;
    const onRecord = vi.fn(
      () =>
        new Promise<boolean>((resolve) => {
          resolveSave = resolve;
        }),
    );
    render(<BeautyWorkbookSimulator slug={slug} sectionNumber={1} onRecord={onRecord} />);
    answer();
    const save = screen.getByRole('button', { name: 'Save practice summary to workbook' });
    fireEvent.click(save);
    fireEvent.click(save);
    expect(onRecord).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('textbox')).toHaveAttribute('readonly');
    fireEvent.change(screen.getByRole('textbox'), {
      target: { value: 'A changed pending answer must not replace the saved snapshot.' },
    });
    expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toContain(
      'Separate used implements',
    );
    expect(screen.getByRole('button', { name: 'Clean tool tray' })).toBeDisabled();
    resolveSave(true);
    await screen.findByText('Practice summary saved in your workbook.');
    expect(screen.getByRole('textbox')).not.toHaveAttribute('readonly');
  });

  it('does not render an invented task for an unsupported chapter', () => {
    const view = render(<BeautyWorkbookSimulator slug={slug} sectionNumber={26} />);
    expect(
      screen.getByRole('heading', { name: 'Match removal to the coating' }),
    ).toBeInTheDocument();
    view.rerender(<BeautyWorkbookSimulator slug={slug} sectionNumber={99} />);
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(view.container).toBeEmptyDOMElement();
  });

  it('allows read-only exploration but prevents workbook mutation', async () => {
    const onRecord = vi.fn().mockResolvedValue(true);
    render(<BeautyWorkbookSimulator slug={slug} sectionNumber={1} readOnly onRecord={onRecord} />);
    fireEvent.click(await screen.findByRole('button', { name: '3D target used' }));
    expect(screen.getByRole('button', { name: 'Used tool container' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(
      screen.queryByRole('button', { name: 'Save practice summary to workbook' }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole('textbox')).toHaveAttribute('readonly');
    expect(onRecord).not.toHaveBeenCalled();
  });
});
