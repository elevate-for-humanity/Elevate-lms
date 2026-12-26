import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProgramNarration } from '@/components/programs/NarratedProgramIntro';
import { ScrollNarrator } from '@/components/home/ScrollNarrator';
import { HomeFeaturedHostShop } from '@/components/home/HomeFeaturedHostShop';

const voice = vi.hoisted(() => ({ play: vi.fn(), prepare: vi.fn(), stop: vi.fn() }));
vi.mock('next/navigation', () => ({ usePathname: () => '/' }));
vi.mock('@/components/voice/useNaturalVoice', () => ({
  useNaturalVoice: () => ({ ...voice, isLoading: false, isPlaying: false }),
  stopAllNaturalVoicePlayback: vi.fn(),
  NATURAL_VOICE_STOP_EVENT: 'elevate:natural-voice-stop',
}));

let visible = 'a';
function appendSections() {
  const main = document.createElement('main');
  for (const id of ['a', 'b']) {
    const section = document.createElement('section');
    section.dataset.scrollNarration = '';
    section.dataset.narration = `Tour ${id}`;
    section.getBoundingClientRect = () => ({ top: visible === id ? 0 : 2000, bottom: visible === id ? 400 : 2400, height: 400 } as DOMRect);
    main.append(section);
  }
  document.body.append(main);
}
function setup() {
  appendSections();
  render(<ScrollNarrator />);
}
async function advance(ms: number) { await act(async () => { vi.advanceTimersByTime(ms); }); }

describe('automatic page narration', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.clearAllMocks(); localStorage.clear(); visible = 'a'; voice.play.mockResolvedValue(true); voice.prepare.mockResolvedValue(true); });
  afterEach(() => { cleanup(); document.querySelectorAll('main').forEach((node) => node.remove()); vi.restoreAllMocks(); vi.useRealTimers(); });
  it('narrates the actual featured Host Shop section after the opening hero', async () => {
    render(<main><HomeFeaturedHostShop /></main>);
    const section = screen.getByRole('heading', { name: 'Barber & Beauty Apprenticeships' }).closest('section')!;
    section.getBoundingClientRect = () => ({ top: 0, bottom: 400, height: 400 } as DOMRect);
    render(<ScrollNarrator />);
    await advance(1400);
    expect(voice.play).toHaveBeenCalledWith(expect.stringContaining('licensed supervision'), expect.objectContaining({ style: 'instructor' }));
  });
  it('automatically narrates a program introduction without listen or download prompts', async () => {
    render(<main><section aria-label="Program introduction"><ProgramNarration text="Train for your next career." source="/audio/program.mp3" /></section></main>);
    const section = screen.getByRole('region', { name: 'Program introduction' });
    section.getBoundingClientRect = () => ({ top: 0, bottom: 400, height: 400 } as DOMRect);
    render(<ScrollNarrator />);
    await advance(1400);
    expect(voice.play).toHaveBeenCalledWith('Train for your next career.', expect.objectContaining({ src: '/audio/program.mp3', style: 'commercial' }));
    expect(screen.queryByRole('button', { name: /listen.*introduction/i })).not.toBeInTheDocument();
    expect(document.querySelector('a[download]')).toBeNull();
  });
  it('detects narration attributes added after an existing section renders', async () => {
    const main = document.createElement('main');
    const section = document.createElement('section');
    section.getBoundingClientRect = () => ({ top: 0, bottom: 400, height: 400 } as DOMRect);
    main.append(section);
    document.body.append(main);
    render(<ScrollNarrator />);
    await act(async () => {
      section.dataset.narration = 'Late introduction';
      section.dataset.scrollNarration = '';
    });
    await advance(1400);
    expect(voice.play).toHaveBeenCalledWith('Late introduction', expect.any(Object));
  });
  it('keeps the page and stop/replay controls usable when browser storage is blocked', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new DOMException('Blocked', 'SecurityError'); });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('Blocked', 'SecurityError'); });
    setup(); await advance(1400);
    expect(voice.play).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Stop page narration' }));
    expect(screen.getByRole('button', { name: 'Play narration for this section' })).toHaveAttribute('aria-pressed', 'false');
    const requests = voice.play.mock.calls.length;
    visible = 'b'; fireEvent.scroll(window); await advance(3000);
    expect(voice.play).toHaveBeenCalledTimes(requests);
    fireEvent.click(screen.getByRole('button', { name: 'Play narration for this section' }));
    await advance(1400);
    expect(voice.play).toHaveBeenCalledTimes(requests + 1);
  });
  it('discovers late streamed sections and does not restart for unrelated DOM changes', async () => {
    render(<ScrollNarrator />);
    expect(screen.queryByRole('button', { name: 'Stop page narration' })).not.toBeInTheDocument();
    await act(async () => { appendSections(); });
    expect(screen.getByRole('button', { name: 'Stop page narration' })).toBeVisible();
    await advance(1400);
    expect(voice.play).toHaveBeenCalledTimes(1);
    await act(async () => { document.querySelector('main')!.append(document.createElement('p')); });
    await advance(2000);
    expect(voice.play).toHaveBeenCalledTimes(1);
  });
  it('keeps an explicit opt-out when narrated sections arrive late', async () => {
    localStorage.setItem('elevate:scroll-narration', 'off');
    render(<ScrollNarrator />);
    await act(async () => { appendSections(); });
    expect(screen.getByRole('button', { name: 'Play narration for this section' })).toHaveAttribute('aria-pressed', 'false');
    await advance(3000);
    expect(voice.play).not.toHaveBeenCalled();
  });
  it('stops narration when the last narrated section is removed', async () => {
    setup(); await advance(1400);
    voice.stop.mockClear();
    await act(async () => { document.querySelector('main')!.replaceChildren(); });
    expect(screen.queryByRole('button', { name: 'Stop page narration' })).not.toBeInTheDocument();
    expect(voice.stop).toHaveBeenCalled();
  });
  it('can stop the guided mode after narration fails, without starting another request', async () => {
    voice.play.mockResolvedValue(false);
    setup(); await advance(1400);
    expect(screen.getByRole('status')).toHaveTextContent('Narration could not start');
    const requests = voice.play.mock.calls.length;
    fireEvent.click(screen.getByRole('button', { name: 'Stop page narration' }));
    expect(localStorage.getItem('elevate:scroll-narration')).toBe('off');
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    visible = 'b'; fireEvent.scroll(window); await advance(3000);
    expect(voice.play).toHaveBeenCalledTimes(requests);
    expect(screen.getByRole('button', { name: 'Play narration for this section' })).toHaveAttribute('aria-pressed', 'false');
  });
  it('does not interrupt a user-started audible video on scroll', async () => {
    setup();
    const video = document.createElement('video');
    Object.defineProperty(video, 'paused', { value: false });
    video.muted = false; video.volume = 1;
    document.querySelector('main')!.append(video);
    await advance(1400);
    visible = 'b'; fireEvent.scroll(window); await advance(850);
    expect(voice.play).not.toHaveBeenCalled();
  });
  it('does not call the speech provider until browser user activation', async () => {
    const activation = { hasBeenActive: false };
    Object.defineProperty(navigator, 'userActivation', {
      configurable: true,
      value: activation,
    });
    try {
      setup();
      await advance(1400);
      expect(voice.play).not.toHaveBeenCalled();
      expect(voice.prepare).not.toHaveBeenCalled();
      expect(screen.getByRole('status')).toHaveTextContent('Touch or click the page');
      activation.hasBeenActive = true;
      await act(async () => { fireEvent.pointerDown(document.body); });
      expect(voice.play).toHaveBeenCalledTimes(1);
    } finally {
      Reflect.deleteProperty(navigator, 'userActivation');
    }
  });
  it('does not restart an autoplayed script on the first touch', async () => {
    setup(); await advance(1400);
    await act(async () => { fireEvent.pointerDown(document.body); });
    expect(voice.play).toHaveBeenCalledTimes(1);
  });
  it('does not replay a completed script when scrolling back to it', async () => {
    setup(); await advance(1400);
    await act(async () => { voice.play.mock.calls[0][1].onEnded(); });
    visible = 'b'; fireEvent.scroll(window); await advance(1000);
    await act(async () => { voice.play.mock.calls[1][1].onEnded(); });
    visible = 'a'; fireEvent.scroll(window); await advance(850);
    expect(voice.play.mock.calls.map(([text]) => text)).toEqual(['Tour a', 'Tour b']);
  });
  it('stops the active script when a different section takes over the screen, pauses, then reads the new section', async () => {
    setup(); await advance(1400);
    expect(voice.play).toHaveBeenCalledTimes(1);
    visible = 'b'; fireEvent.scroll(window); await advance(250);
    // The scroll settled on section b: section a's speech stops at once
    // instead of talking over the section now on screen.
    expect(voice.stop).toHaveBeenCalled();
    expect(voice.play).toHaveBeenCalledTimes(1);
    await advance(969);
    expect(voice.play).toHaveBeenCalledTimes(1);
    await advance(1);
    expect(voice.play.mock.calls.map(([text]) => text)).toEqual(['Tour a', 'Tour b']);
  });
  it('stops the active script when its section has scrolled off the screen entirely', async () => {
    setup(); await advance(1400);
    // Both sections off screen (the harness parks non-visible sections at
    // top: 2000): the speaking section has left the screen, so it stops
    // and nothing new starts.
    visible = 'none';
    fireEvent.scroll(window); await advance(3000);
    expect(voice.stop).toHaveBeenCalled();
    expect(voice.play).toHaveBeenCalledTimes(1);
  });
  it('releases the narration slot when another voice takes over', async () => {
    setup(); await advance(1400);
    await act(async () => { window.dispatchEvent(new Event('elevate:natural-voice-stop')); });
    visible = 'b'; fireEvent.scroll(window); await advance(850);
    expect(voice.play.mock.calls.map(([text]) => text)).toEqual(['Tour a', 'Tour b']);
  });
  it('cancels a waiting transition when narration is turned off', async () => {
    setup(); await advance(1400);
    visible = 'b';
    await act(async () => { voice.play.mock.calls[0][1].onEnded(); });
    fireEvent.click(screen.getByRole('button', { name: 'Stop page narration' }));
    await advance(3000);
    expect(voice.play).toHaveBeenCalledTimes(1);
  });
  it('allows the next touch to retry blocked autoplay', async () => {
    voice.play.mockResolvedValueOnce(false).mockResolvedValue(true);
    setup(); await advance(1400);
    await act(async () => { fireEvent.pointerDown(document.body); });
    expect(voice.play).toHaveBeenCalledTimes(2);
  });
  it('offers a one-tap start when the browser blocks autoplay without reporting a service failure', async () => {
    voice.play.mockImplementationOnce(async (_text, options) => {
      options.onPlaybackBlocked();
      return false;
    }).mockResolvedValue(true);
    setup(); await advance(1400);
    expect(screen.getByRole('status')).toHaveTextContent('Touch or click the page');
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss narration notice' }));
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Play narration for this section' })).toBeVisible();
    expect(screen.queryByText(/Narration could not start/)).not.toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Play narration for this section' }));
    });
    expect(voice.play).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('button', { name: 'Stop page narration' })).toBeVisible();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });
  it('does not race a pending request against the first touch', async () => {
    let complete!: (started: boolean) => void;
    voice.play.mockReturnValue(new Promise<boolean>((resolve) => { complete = resolve; }));
    setup(); await advance(1400);
    await act(async () => { fireEvent.pointerDown(document.body); });
    expect(voice.play).toHaveBeenCalledTimes(1);
    await act(async () => { complete(true); });
  });
});
