import { fireEvent, render, screen, act, cleanup } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { existsSync } from 'node:fs';
import { PUBLIC_ROUTE_REGISTRY } from '@/lib/navigation/public-route-registry';
import { visitorStory } from '@/components/marketing/visitor-story';
import VisitorCommercial from '@/components/marketing/VisitorCommercial';

const { play, stop } = vi.hoisted(() => ({
  play: vi.fn(async (_line: string, _options: { onEnded: () => void }) => true),
  stop: vi.fn(),
}));
vi.mock('@/components/voice/useNaturalVoice', () => ({
  useNaturalVoice: () => ({ play, stop, isLoading: false }),
}));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.useRealTimers();
});
describe('visitor guides', () => {
  it('loads no media until requested, advances on narration and stops on close', async () => {
    HTMLDialogElement.prototype.showModal = function () {
      this.open = true;
    };
    HTMLDialogElement.prototype.close = function () {
      this.open = false;
    };
    render(<VisitorCommercial path="/programs/hvac-technician" />);
    expect(play).not.toHaveBeenCalled();
    expect(document.querySelector('video')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Watch a quick guide/ }));
    expect(play).toHaveBeenCalledTimes(1);
    expect(document.querySelector('video')?.muted).toBe(true);
    await act(async () => play.mock.calls[0][1].onEnded());
    expect(screen.getByText(/technicians use tools/, { selector: '[aria-live]' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Close video/ }));
    expect(stop).toHaveBeenCalled();
    await act(async () => play.mock.calls[1][1].onEnded());
    expect(play).toHaveBeenCalledTimes(2);
  });
  it('keeps captions and the host application available without speech', async () => {
    vi.useFakeTimers();
    play.mockResolvedValueOnce(false);
    render(<VisitorCommercial path="/partners/host-shops" />);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Watch a quick guide/ }));
    });
    expect(screen.getByText(/Voice unavailable/)).toBeTruthy();
    expect(screen.getByRole('link').getAttribute('href')).toBe('/partners/host-shop/apply');
    await act(async () => vi.advanceTimersByTime(13000));
    expect(screen.getByText(/network is free/, { selector: '[aria-live]' })).toBeTruthy();
    expect(play).toHaveBeenCalledTimes(1);
  });
  it('keeps privileged routes and query values out of public guides', () => {
    for (const path of [
      '/checkout',
      '/admin',
      '/account',
      '/login',
      '/apply/student',
      '/programs/cna/payment-setup',
      '/host-shop/dashboard',
      '/sites/demo',
      '/store',
      '/lms',
      '/partners/host-shop/apply',
      '/programs/one/documents',
      '/tax',
    ])
      expect(visitorStory(path)).toBeNull();
    expect(visitorStory('/programs?name=private')).toEqual(visitorStory('/programs'));
  });
  it('uses real assets and a different destination on every registered guide', () => {
    const scripts = new Set<string>();
    for (const { path } of PUBLIC_ROUTE_REGISTRY) {
      const item = visitorStory(path);
      if (!item) continue;
      expect(item.href).not.toBe(path);
      expect(item.lines).toHaveLength(3);
      expect(scripts.has(item.lines[0]), path).toBe(false);
      scripts.add(item.lines[0]);
      for (const name of item.photos)
        expect(existsSync('public/images/pages/' + name + '.webp'), name).toBe(true);
      if (item.film) expect(existsSync('public/videos/' + item.film + '.mp4')).toBe(true);
    }
    expect(scripts.size).toBeGreaterThan(50);
  });
});
