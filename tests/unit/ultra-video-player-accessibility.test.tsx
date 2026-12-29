import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { UltraVideoPlayer } from '@/components/video/UltraVideoPlayer';

vi.mock('@/lib/xapi/xapi-client', () => ({ trackLessonProgress: vi.fn() }));
afterEach(cleanup);

it('names the controls exposed after the video loads and announces state changes', () => {
  const { container } = render(<UltraVideoPlayer src="/lesson.mp4" />);
  const video = container.querySelector('video')!;
  fireEvent.canPlay(video);
  const button = (name: string) => screen.getByRole('button', { name });
  for (const name of ['Go back 10 seconds', 'Restart video', 'Skip forward 10 seconds',
    'Play video', 'Mute video', 'Enter picture-in-picture', 'Enter fullscreen']) {
    expect(button(name)).toBeTruthy();
  }
  const volume = screen.getByRole('slider', { name: 'Video volume' });
  fireEvent.change(volume, { target: { value: '0' } });
  fireEvent.click(button('Unmute video'));
  expect(video.volume).toBeGreaterThan(0);
  expect(video.muted).toBe(false);
  fireEvent.play(video);
  expect(button('Pause video')).toBeTruthy();
  fireEvent.click(button('Video settings'));
  expect(button('Video settings').getAttribute('aria-expanded')).toBe('true');
  expect(screen.queryAllByRole('button', { name: '' })).toHaveLength(0);
});
