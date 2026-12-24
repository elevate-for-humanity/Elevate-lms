import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (file: string) => fs.readFileSync(path.resolve(file), 'utf8');

describe('one speech channel across every speaking surface', () => {
  it('the voice layer owns the registry and the shared stop reaches it', () => {
    const voice = read('components/voice/useNaturalVoice.ts');
    expect(voice).toContain('export function registerSpeechAudio');
    expect(voice).toContain('export function claimSpeechChannel');
    const stop = voice.slice(
      voice.indexOf('export function stopAllNaturalVoicePlayback'),
      voice.indexOf('function naturalVoiceCacheKey'),
    );
    expect(stop).toContain('pauseRegisteredSpeechAudio()');
  });

  it('the hero voiceover registers, claims the channel, and stops when scrolled away', () => {
    const hero = read('components/marketing/HeroVideo.tsx');
    expect(hero).toContain('registerSpeechAudio(audio)');
    expect(hero).toContain('claimSpeechChannel(audio)');
    expect(hero).toContain('scrollStartedAudioRef');
    // Only scroll-started playback is stopped on scroll-away; the visitor's
    // own sound-control playback is left alone.
    const observer = hero.slice(
      hero.indexOf('const observer = new IntersectionObserver'),
      hero.indexOf("{ threshold: [0, 0.2, 0.55] }"),
    );
    expect(observer).toContain('scrollStartedAudioRef.current');
    expect(observer).toContain('audioRef.current?.pause()');
  });

  it('the host shop showcase narration registers and claims the channel', () => {
    const showcase = read('components/programs/beauty/HostShopShowcase.tsx');
    expect(showcase).toContain('registerSpeechAudio(audio)');
    expect(showcase).toContain('claimSpeechChannel(narrationAudio)');
  });

  it('the tenant recorded introduction claims the channel before it speaks', () => {
    const intro = read('components/tenant/TenantRecordedIntroduction.tsx');
    expect(intro).toContain('claimSpeechChannel(spoken)');
  });

  it('the tenant storefront film yields the channel when it becomes audible', () => {
    const storefront = read('components/tenant/WellnessStorefront.tsx');
    expect(storefront).toContain('if (!film.muted) stopAllNaturalVoicePlayback();');
  });
});
