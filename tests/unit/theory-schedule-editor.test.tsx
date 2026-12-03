import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import TheoryScheduleEditor from '@/components/apprenticeship/TheoryScheduleEditor';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('shows the assigned study block before any learner edit', async () => {
  const fetchSchedule = vi.fn(async () => Response.json({
    schedule: {
      days_of_week: [1, 2, 3, 4],
      start_time: '18:00:00',
      end_time: '18:45:00',
      learner_confirmed_at: null,
      weekly_target_minutes: 180,
      weekly_max_minutes: 600,
    },
    readOnly: false,
  }));
  vi.stubGlobal('fetch', fetchSchedule);
  render(<TheoryScheduleEditor />);

  expect(await screen.findByText('Your weekly target')).toBeInTheDocument();
  expect(screen.getByRole('checkbox', { name: /Monday/i })).toBeChecked();
  expect(screen.getByLabelText('Theory start time')).toHaveValue('18:00');
  expect(screen.getByLabelText('Theory end time')).toHaveValue('18:45');
  expect(screen.getByRole('button', { name: 'Save schedule changes' })).toBeEnabled();
  expect(fetchSchedule).toHaveBeenCalledExactlyOnceWith('/api/apprentice/theory-schedule');
});
