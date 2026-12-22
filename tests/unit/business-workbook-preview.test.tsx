import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
vi.mock('@/components/lms/BusinessStation3D', () => ({
  default: (props: { movedUnits: number; onMove: (units: number) => void }) => (
    <button onClick={() => props.onMove(props.movedUnits + 1)}>
      Transfer from 3D source block
    </button>
  ),
}));
import LearningWorkspace from '@/components/lms/LearningWorkspace';
import BusinessWorkbookSimulator from '@/components/lms/BusinessWorkbookSimulator';
afterEach(cleanup);

function renderWorkspace() {
  return render(
    <LearningWorkspace
      instructions={
        <BusinessWorkbookSimulator
          workbookSlug="intuit-bookkeeping-guided-practice"
          sectionNumber={3}
          onRecord={vi.fn().mockResolvedValue(true)}
        />
      }
      preview={<p>Existing lesson preview</p>}
    />,
  );
}

describe('accounting simulation inside the real learning workspace', () => {
  it('keeps task and assignment controls on the left and portals the live accounting model to the right', async () => {
    renderWorkspace();
    const instructions = screen.getByRole('region', {
      name: 'Instructions & activities',
    });
    const preview = screen.getByRole('region', { name: 'Lesson preview' });
    expect(within(instructions).getByRole('button', { name: 'Transfer one block' })).toBeTruthy();
    expect(within(instructions).getByLabelText('Ending cash ($)')).toBeTruthy();
    expect(
      within(instructions).getByRole('button', {
        name: 'Add accounting attempt to workbook',
      }),
    ).toBeTruthy();
    expect(
      within(instructions).queryByRole('region', {
        name: 'Accounting transfer preview',
      }),
    ).toBeNull();
    expect(
      within(preview).getByRole('region', {
        name: 'Accounting transfer preview',
      }),
    ).toBeTruthy();
    expect(within(preview).getByLabelText('Destination blocks transferred')).toHaveTextContent('0');
    fireEvent.click(
      within(instructions).getByRole('button', {
        name: 'Explore accounting model in 3D',
      }),
    );
    const modelAction = await within(preview).findByRole('button', {
      name: 'Transfer from 3D source block',
    });
    expect(
      within(instructions).queryByRole('button', {
        name: 'Transfer from 3D source block',
      }),
    ).toBeNull();
    fireEvent.click(modelAction);
    expect(within(preview).getByLabelText('Destination blocks transferred')).toHaveTextContent('1');
    expect(within(instructions).getByText('Cash: 19 blocks. Supplies: 1 blocks.')).toBeTruthy();
    fireEvent.click(within(instructions).getByRole('button', { name: 'Transfer one block' }));
    expect(within(preview).getByLabelText('Destination blocks transferred')).toHaveTextContent('2');
    expect(within(preview).getByLabelText('Source blocks remaining')).toHaveTextContent('18');
    expect(within(preview).queryByLabelText('Ending cash ($)')).toBeNull();
    expect(within(preview).getByText('Existing lesson preview')).toBeTruthy();
  });

  it('preserves typed assignments and the transfer when switching phone instruction/preview views and closing 3D', async () => {
    const originalWidth = window.innerWidth;
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      writable: true,
      value: 390,
    });
    try {
      const { container } = renderWorkspace();
      const instructions = screen.getByRole('region', {
        name: 'Instructions & activities',
      });
      fireEvent.change(within(instructions).getByLabelText('Ending cash ($)'), {
        target: { value: '700' },
      });
      fireEvent.change(
        within(instructions).getByLabelText('Explain the accounts and source evidence'),
        {
          target: {
            value: 'Keep this source-document explanation while changing workspace views.',
          },
        },
      );
      fireEvent.click(
        within(instructions).getByRole('button', {
          name: 'Transfer one block',
        }),
      );
      fireEvent.click(
        within(instructions).getByRole('button', {
          name: 'Explore accounting model in 3D',
        }),
      );
      await screen.findByRole('button', {
        name: 'Transfer from 3D source block',
      });
      fireEvent.click(screen.getByRole('button', { name: 'Lesson preview', exact: true }));
      expect(container.querySelector('[data-learning-workspace]')).toHaveAttribute(
        'data-view',
        'preview',
      );
      expect(screen.getByLabelText('Destination blocks transferred')).toHaveTextContent('1');
      fireEvent.click(
        screen.getByRole('button', {
          name: 'Instructions & activities',
          exact: true,
        }),
      );
      expect(container.querySelector('[data-learning-workspace]')).toHaveAttribute(
        'data-view',
        'instructions',
      );
      expect(within(instructions).getByLabelText('Ending cash ($)')).toHaveValue(700);
      expect(
        within(instructions).getByLabelText('Explain the accounts and source evidence'),
      ).toHaveValue('Keep this source-document explanation while changing workspace views.');
      fireEvent.click(
        within(instructions).getByRole('button', {
          name: 'Close accounting model',
        }),
      );
      expect(screen.queryByRole('button', { name: 'Transfer from 3D source block' })).toBeNull();
      expect(screen.getByLabelText('Destination blocks transferred')).toHaveTextContent('1');
      fireEvent.click(
        within(instructions).getByRole('button', {
          name: 'Transfer one block',
        }),
      );
      expect(screen.getByLabelText('Destination blocks transferred')).toHaveTextContent('2');
    } finally {
      Object.defineProperty(window, 'innerWidth', {
        configurable: true,
        writable: true,
        value: originalWidth,
      });
    }
  });
});
