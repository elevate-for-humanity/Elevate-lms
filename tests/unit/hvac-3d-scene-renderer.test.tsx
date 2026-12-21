import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import Hvac3dSceneRenderer from '@/components/lms/Hvac3dSceneRenderer';
import type { Hvac3dSceneRenderProps } from '@/lib/lms/hvac-3d-task-types';

afterEach(() => {
  cleanup();
});

const baseProps: Hvac3dSceneRenderProps = {
  parts: [
    { id: 'compressor', label: 'Compressor', description: 'Pumps refrigerant through the system.' },
    { id: 'disconnect', label: 'Disconnect Switch' },
  ],
  partStates: {},
  attachments: {},
  identifiedPartIds: [],
  selectedPartId: null,
  activeTask: null,
  disabled: false,
  onPartInteract: vi.fn(),
  onSelectPart: vi.fn(),
};

describe('Hvac3dSceneRenderer', () => {
  it('degrades to an accessible part-list scene for a scene id without a dedicated renderer', () => {
    const onPartInteract = vi.fn();
    render(
      <Hvac3dSceneRenderer {...baseProps} sceneId="some-future-scene" onPartInteract={onPartInteract} />,
    );
    expect(screen.getByRole('group', { name: 'Equipment scene parts' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Compressor/ }));
    expect(onPartInteract).toHaveBeenCalledWith('compressor');
  });

  it('shows the demonstration target banner with the part description', () => {
    render(
      <Hvac3dSceneRenderer {...baseProps} sceneId="some-future-scene" highlightPartId="compressor" />,
    );
    expect(screen.getByText(/Demonstration target: Compressor/)).toBeTruthy();
    expect(screen.getByText(/Pumps refrigerant through the system/)).toBeTruthy();
  });

  it('renders no banner and no crash when there are no parts', () => {
    render(<Hvac3dSceneRenderer {...baseProps} parts={[]} sceneId="some-future-scene" />);
    expect(screen.queryByText(/Demonstration target/)).toBeNull();
    expect(screen.getByRole('group', { name: 'Equipment scene parts' })).toBeTruthy();
  });
});
