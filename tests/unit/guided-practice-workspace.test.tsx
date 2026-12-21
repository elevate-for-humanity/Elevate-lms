/**
 * Guided practice workspace UI: saved entries are shown back to the
 * student, and saving posts through the existing interactions endpoint
 * as a 'guided-practice' attempt.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import GuidedPracticeWorkspace from '@/components/lms/GuidedPracticeWorkspace';
import { exerciseToGuidedPracticeInteraction } from '@/lib/lms/guided-practice';

vi.mock('@/components/TextToSpeech', () => ({ default: () => null }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const courseId = '11111111-1111-4111-8111-111111111111';
const lessonId = '22222222-2222-4222-8222-222222222222';
const exercise = {
  id: 'invoice-practice',
  title: 'Record the invoice',
  instructions: ['Open the sales ledger.', 'Enter the $750 invoice once.'],
  workedExample: 'For example…',
  expectedArtifact: 'A balanced ledger entry.',
};

describe('GuidedPracticeWorkspace', () => {
  it('shows a returning student their previously saved entries', () => {
    const interaction = exerciseToGuidedPracticeInteraction('lesson-1', exercise, 0, {
      interaction_id: 'lesson-1-exercise-invoice-practice',
      answers: ['My earlier ledger work.', 'My earlier entry work.', 'My earlier deliverable.'],
      completed: true,
      attempts: 1,
    });
    render(<GuidedPracticeWorkspace interaction={interaction} courseId={courseId} lessonId={lessonId} />);
    expect(screen.getByDisplayValue('My earlier ledger work.')).toBeInTheDocument();
    expect(screen.getByDisplayValue('My earlier entry work.')).toBeInTheDocument();
    expect(screen.getByDisplayValue('My earlier deliverable.')).toBeInTheDocument();
    expect(screen.getByText('Complete')).toBeInTheDocument();
  });

  it('saves step + deliverable entries through the interactions endpoint', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({ success: true, attempt: { completed: true, score: 100, attempts: 1 } }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);
    const interaction = exerciseToGuidedPracticeInteraction('lesson-1', exercise, 0, null);
    render(<GuidedPracticeWorkspace interaction={interaction} courseId={courseId} lessonId={lessonId} />);

    fireEvent.change(screen.getByLabelText(/Step 1:/), { target: { value: 'Opened the ledger.' } });
    fireEvent.change(screen.getByLabelText(/Step 2:/), { target: { value: 'Entered $750 once.' } });
    fireEvent.change(screen.getByLabelText(/Deliverable:/), { target: { value: 'Balanced entry.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save my work' }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/learner/interactions');
    expect(JSON.parse(init.body)).toEqual({
      courseId,
      lessonId,
      interactionId: 'lesson-1-exercise-invoice-practice',
      interactionType: 'guided-practice',
      responses: ['Opened the ledger.', 'Entered $750 once.', 'Balanced entry.'],
    });
    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent('Guided practice complete'),
    );
  });
});
