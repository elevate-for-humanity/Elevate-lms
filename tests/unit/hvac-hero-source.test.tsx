// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { act, render } from '@testing-library/react';
import ProgramCohortFlyer from '@/components/programs/ProgramCohortFlyer';
import EngagementReelSection from '../../apps/marketing/app/programs/EngagementReelSection';
import { renderToStaticMarkup } from 'react-dom/server';
import HvacTrainingShowcase, { HvacLabHero, HvacProgramFilm } from '@/components/programs/HvacTrainingShowcase';

describe('server-rendered HVAC hero source', () => {
  it('links the homepage feature directly to public WorkOne orientation scheduling, not learner login', () => {
    const root = document.createElement('div');
    root.innerHTML = renderToStaticMarkup(<HvacTrainingShowcase compact />);
    expect(root.querySelector('video, #hvac-program-film')).toBeNull();
    expect(root.querySelector('h2')).toHaveTextContent('HVAC');
    expect(root.querySelector('a[href="/programs/hvac-technician"]')).toHaveTextContent(
      'View HVAC program',
    );
    const workone = root.querySelector(
      'a[href="https://workoneindy.as.me/schedule/e8f310c0/appointment/91381838"]',
    );
    expect(workone).toHaveTextContent('Schedule your WorkOne orientation');
    expect(workone).toHaveAttribute('rel', 'noopener noreferrer');
    expect(root.querySelector('a[href="/onboarding/learner/orientation"]')).toBeNull();
    expect(root.querySelectorAll('a[href="https://workoneindy.as.me/schedule/e8f310c0/appointment/91381838"]')).toHaveLength(1);
    expect(root.textContent).toContain('Schedule your WorkOne orientation, then connect with Elevate.');
    expect(root.textContent).not.toContain('Complete your WorkOne orientation');
  });
  it('keeps the film on the dedicated HVAC program page', () => {
    const root = document.createElement('div');
    root.innerHTML = renderToStaticMarkup(<HvacTrainingShowcase />);
    expect(root.querySelector('#hvac-program-film video')).toHaveAttribute(
      'src', '/videos/hvac-recruitment-20261029.mp4',
    );
  });
  it('uses a full-width photo banner with a link to the in-page film', () => {
    const root = document.createElement('div');
    root.innerHTML = renderToStaticMarkup(<HvacLabHero />);
    expect(root.querySelector('video')).toBeNull();
    const hero = root.querySelector('img');
    expect(hero).toHaveAttribute('src', '/images/hvac-hero.webp');
    expect(hero).not.toHaveAttribute('srcset');
    const gallery = document.createElement('div');
    gallery.innerHTML = renderToStaticMarkup(<HvacTrainingShowcase />);
    const shared = gallery.querySelector('img[src="/images/hvac-hero.webp"]');
    expect(shared).toHaveAttribute('loading', 'lazy');
    expect(shared).not.toHaveAttribute('srcset');
    const flyer = document.createElement('div');
    flyer.innerHTML = renderToStaticMarkup(
      <ProgramCohortFlyer programSlug="hvac-technician" programTitle="HVAC Certification" />,
    );
    const thumbnail = flyer.querySelector('img');
    expect(thumbnail).toHaveAttribute('src', '/images/hvac-hero.webp');
    expect(thumbnail).not.toHaveAttribute('srcset');
    expect(root.querySelector('img')?.className).toContain('object-cover');
    expect(root.querySelector('a')?.getAttribute('href')).toBe('#hvac-program-film');
  });

  it('keeps the complete portrait film in its own naturally sized player', () => {
    const root = document.createElement('div');
    root.innerHTML = renderToStaticMarkup(<HvacProgramFilm />);
    const video = root.querySelector('video');
    expect(root.querySelector('#hvac-program-film')).not.toBeNull();
    expect(video?.getAttribute('src')).toBe('/videos/hvac-recruitment-20261029.mp4');
    expect(video?.getAttribute('preload')).toBe('metadata');
    expect(video).toHaveAttribute('controls');
    expect(video).toHaveAttribute('playsinline');
    expect(video).not.toHaveAttribute('autoplay');
    expect(video).toHaveAttribute('width', '720');
    expect(video).toHaveAttribute('height', '900');
    expect(video?.className).toContain('h-auto');
    expect(video?.className).toContain('aspect-[4/5]');
    expect(video?.className).toContain('object-contain');
    expect(video?.getAttribute('style')).toMatch(/aspect-ratio:\s*4\s*\/\s*5/);
    expect(video?.className).not.toContain('max-h-');
  });
});


describe('optional engagement media startup', () => {
  const reel = <EngagementReelSection heading="Watch the reel" src="/videos/engagement/hvac-training-reel.mp4" poster="/images/engagement/hvac-training-reel.webp" title="HVAC training reel" caption="Training" hashtags="#HVAC" />;

  it('does not request the secondary video from server-rendered HTML', () => {
    const root = document.createElement('div');
    root.innerHTML = renderToStaticMarkup(reel);
    expect(root.querySelector('video')).toBeNull();
    expect(root.querySelector('img')).toHaveAttribute('alt', 'HVAC training reel');
  });

  it('mounts the original player when the reel approaches the viewport and keeps it mounted', async () => {
    let notify: IntersectionObserverCallback | undefined;
    const observe = vi.fn();
    const disconnect = vi.fn();
    class Observer {
      constructor(callback: IntersectionObserverCallback) { notify = callback; }
      observe = observe;
      disconnect = disconnect;
    }
    vi.stubGlobal('IntersectionObserver', Observer);
    const view = render(reel);
    try {
      expect(observe).toHaveBeenCalledTimes(1);
      const poster = view.container.querySelector('img');
      expect(poster).toHaveAttribute('alt', 'HVAC training reel');
      expect(view.container.querySelector('video')).toBeNull();
      const send = (isIntersecting: boolean) => notify?.([{ isIntersecting } as IntersectionObserverEntry], {} as IntersectionObserver);
      await act(async () => { send(false); });
      expect(view.container.querySelector('video')).toBeNull();
      await act(async () => { send(true); });
      expect(view.container.querySelector('img')).toBe(poster);
      expect(poster?.isConnected).toBe(true);
      const video = view.container.querySelector('video');
      expect(video).toHaveAttribute('src', '/videos/engagement/hvac-training-reel.mp4');
      expect(video).not.toHaveAttribute('autoplay');
      expect(disconnect).toHaveBeenCalled();
      await act(async () => { send(false); });
      expect(view.container.querySelector('video')).toBe(video);
      expect(view.container.querySelector('img')).toBe(poster);
    } finally {
      view.unmount();
      vi.unstubAllGlobals();
    }
  });
});
