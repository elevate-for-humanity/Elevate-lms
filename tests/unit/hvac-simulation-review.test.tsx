import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
const m = vi.hoisted(() => ({
  filters: [] as unknown[],
  error: null as unknown,
  rows: null as unknown[] | null,
}));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    from: (table: string) => {
      m.filters.push(table);
      const q: any = {
        select: () => q,
        eq: (key: string, value: string) => {
          m.filters.push([key, value]);
          return q;
        },
        like: (key: string, value: string) => {
          m.filters.push([key, value]);
          return q;
        },
        order: (column: string) => {
          m.filters.push(['order', column]);
          return q;
        },
        range: async (start: number, end: number) => {
          m.filters.push(['range', start, end]);
          return {
            error: m.error,
            data: m.rows ?? [
              {
                learner_id: 'assigned-learner',
                lesson_id: 'unknown',
                score: 90,
                attempts: 2,
                completed: true,
                updated_at: '2026-11-25',
                weak_objectives: [],
              },
            ],
          };
        },
      };
      return q;
    },
  }),
}));
import HvacSimulationReview from '@/components/lms/HvacSimulationReview';
it('reads server scores through authenticated RLS and labels them separately from hours/certification', async () => {
  render(await HvacSimulationReview());
  expect(screen.getByRole('region', { name: 'HVAC simulation practice review' })).toBeVisible();
  expect(screen.getByText(/Best score: 90/)).toBeVisible();
  expect(screen.getByText(/do not verify physical hands-on hours or certification/)).toBeVisible();
  expect(m.filters).toContainEqual(['interaction_id', 'hvac-sim:%']);
  expect(m.filters).toContainEqual(['course_id', 'd48c61c4-8880-4d9d-9ab5-fab4dd51b201']);
});
it('does not present a failed evidence lookup as an empty or successful review', async () => {
  m.error = { message: 'unavailable' };
  await expect(HvacSimulationReview()).rejects.toThrow('could not be loaded');
});

it('paginates older private evidence and sends no hidden fault seed in the instructor markup', async () => {
  m.error = null;
  m.rows = Array.from({ length: 21 }, (_, i) => ({
    learner_id: 'scoped-' + i,
    lesson_id: 'lesson-id',
    interaction_id: 'hvac-sim:service-call:v1:furnace',
    score: 100,
    attempts: 1,
    completed: true,
    updated_at: '2026-12-10',
    history: [
      {
        seed: 'private-seed-' + i,
        readings: [{ point: 'filter', tool: 'eyes', value: 'Evidence ' + i }],
        result: {
          diagnosis: 45,
          evidence: 20,
          safety: 20,
          efficiency: 15,
          score: 100,
          selection: 'Selected ' + i,
          feedback: 'Reviewed',
        },
      },
    ],
  }));
  const { container } = render(await HvacSimulationReview({ page: '2' }));
  expect(m.filters).toContainEqual(['range', 20, 40]);
  expect(m.filters).toContainEqual(['order', 'id']);
  expect(screen.getByRole('link', { name: 'Newer labs' })).toHaveAttribute(
    'href',
    '?view=reviews&simulationPage=1#hvac-simulation-review',
  );
  expect(screen.getByRole('link', { name: 'Older labs' })).toHaveAttribute(
    'href',
    '?view=reviews&simulationPage=3#hvac-simulation-review',
  );
  expect(container.textContent).toContain('Selected 19');
  expect(container.textContent).not.toContain('Selected 20');
  expect(container.innerHTML).not.toContain('private-seed-');
  m.rows = null;
});
