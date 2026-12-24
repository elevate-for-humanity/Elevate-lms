import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const source = fs.readFileSync(path.resolve('components/home/ScrollNarrator.tsx'), 'utf8');

describe('homepage scroll narration lifecycle', () => {
  it('enables the guided narration by default and remembers an explicit opt-out', () => {
    expect(source).toContain("const NARRATION_PREFERENCE_KEY = 'elevate:scroll-narration'");
    expect(source).toContain('const [enabled, setEnabled] = useState(true)');
    expect(source).toContain("if (preference === 'off') setEnabled(false)");
    expect(source).toContain("window.localStorage.setItem(NARRATION_PREFERENCE_KEY, 'off')");
    expect(source).toContain("window.localStorage.setItem(NARRATION_PREFERENCE_KEY, 'on')");
  });

  it('times narration to the screen: same section keeps speaking, a new dominant section stops the old speech', () => {
    const scrollHandler = source.slice(
      source.indexOf('const synchronizeNarrationToScroll'),
      source.indexOf("window.addEventListener('scroll'"),
    );
    // Small movements within the speaking section never restart it.
    expect(scrollHandler).toContain('if (visible && visible === current) return;');
    // A different section taking over the screen — or the speaking section
    // leaving it — stops the old speech, and the standard section pause
    // times the handoff so the two speeches never run into each other.
    expect(scrollHandler).toContain('stop()');
    expect(scrollHandler).toContain('lastNarrationRef.current = null');
    expect(scrollHandler).toContain('SECTION_PAUSE_MS');
    expect(scrollHandler).toContain('sectionVisibleRatio(current)');
    expect(scrollHandler).toContain('void narrateVisibleSection()');
    expect(source).toContain("window.addEventListener('scroll', synchronizeNarrationToScroll");
    expect(source).not.toContain("window.addEventListener('wheel'");
  });

  it('does not cut off narration in the gap between page sections', () => {
    const noSection = source.slice(
      source.indexOf('if (!section)'),
      source.indexOf('const text = narrationFor(section)'),
    );
    expect(noSection).not.toContain('stop()');
    expect(noSection).not.toContain('lastNarrationRef.current = null');
  });

  it('warms opening narration and attempts the visible section on entry', () => {
    expect(source).toContain('sections.slice(0, 3).forEach(preload)');
    expect(source).toContain('void narrateVisibleSection();');
  });

  it('uses the next ordinary page interaction when mobile autoplay is blocked', () => {
    expect(source).toContain('Narration could not start. Turn narration off and on to retry.');
    expect(source).toContain("window.addEventListener('pointerdown', beginFromNaturalInteraction");
    expect(source).toContain("window.addEventListener('keydown', beginFromNaturalInteraction");
  });

  it('restarts narration interrupted by media and only deduplicates completed sections', () => {
    const end = source.slice(source.indexOf('onEnded: () =>'), source.indexOf('onError: () =>'));
    const start = source.slice(source.indexOf('const started = await playback'), source.indexOf('return started;'));
    const interrupt = source.slice(source.indexOf('const governAudibleMedia'), source.indexOf('const continueAfterMedia'));
    expect(end).toContain('narratedRef.current.add(key)');
    expect(start).not.toContain('narratedRef.current.add(key)');
    expect(interrupt).toContain('lastNarrationRef.current = null');
    expect(source).toContain('window.setTimeout(() => continueRef.current(), SECTION_PAUSE_MS)');
  });

  it('does not rebuild scroll listeners for transient playback state', () => {
    const scrollEffect = source.slice(
      source.indexOf('const synchronizeNarrationToScroll'),
      source.indexOf('const toggle ='),
    );
    expect(scrollEffect).not.toContain('isPlaying');
    expect(scrollEffect).not.toContain('isLoading');
  });
});
