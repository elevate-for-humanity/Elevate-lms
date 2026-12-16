import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import HvacClockInReadinessNote, {
  HVAC_CLOCK_IN_READINESS_NOTE,
  HVAC_HANDS_ON_PROGRAM_SLUGS,
  isHvacHandsOnProgramSlug,
} from '@/components/learner/HvacClockInReadinessNote';

const NOTE_COPY =
  'Please do not clock in until you are ready to begin your hands-on training. Clock in only when you are starting your training session.';

describe('HvacClockInReadinessNote', () => {
  it('uses the exact owner-directed copy', () => {
    expect(HVAC_CLOCK_IN_READINESS_NOTE).toBe(NOTE_COPY);
  });

  it.each([...HVAC_HANDS_ON_PROGRAM_SLUGS])(
    'renders the note above clock-in for the %s enrollment slug',
    (programSlug) => {
      const html = renderToStaticMarkup(<HvacClockInReadinessNote programSlug={programSlug} />);
      expect(html).toContain(NOTE_COPY);
    },
  );

  it.each(['barber-apprenticeship', 'bookkeeping', '', null, undefined])(
    'renders nothing for a non-HVAC slug (%s)',
    (programSlug) => {
      const html = renderToStaticMarkup(
        <HvacClockInReadinessNote programSlug={programSlug as string | null | undefined} />,
      );
      expect(html).toBe('');
    },
  );

  it('scopes by exactly the slug set the hands-on attendance API accepts', () => {
    const route = readFileSync('apps/lms/app/api/attendance/hands-on/route.ts', 'utf8');
    for (const slug of HVAC_HANDS_ON_PROGRAM_SLUGS) {
      expect(route).toContain(`'${slug}'`);
      expect(isHvacHandsOnProgramSlug(slug)).toBe(true);
    }
    expect(isHvacHandsOnProgramSlug('hvac-technician-2')).toBe(false);
  });
});

describe('HVAC clock pointers land on the hands-on clock', () => {
  const handsOnClock = readFileSync('components/learner/HvacHandsOnClock.tsx', 'utf8');
  const lessonPage = readFileSync(
    'apps/lms/app/lms/courses/[courseId]/lessons/[lessonId]/page.tsx',
    'utf8',
  );
  const startHere = readFileSync('components/learner/HvacStartHere.tsx', 'utf8');
  // components/lms/LMSNavigation.tsx was a dead shell deleted in the
  // Dec-16 fold; the live learner shell is the LMS (app) layout.
  const lmsLayout = readFileSync('apps/lms/app/lms/(app)/layout.tsx', 'utf8');

  it('renders the readiness note inside the hands-on clock, before the clock-in button', () => {
    expect(handsOnClock).toContain('<HvacClockInReadinessNote');
    expect(handsOnClock.indexOf('<HvacClockInReadinessNote')).toBeLessThan(
      handsOnClock.indexOf('Clock in for hands-on training'),
    );
  });

  it('links the lesson-page hands-on note to the hands-on attendance page', () => {
    expect(lessonPage).toContain('<a href="/lms/attendance"');
    expect(lessonPage).toContain('Open hands-on attendance');
  });

  it('never points HVAC lesson, start-here, or learner-nav surfaces at the geofence clock', () => {
    for (const source of [lessonPage, startHere, lmsLayout, handsOnClock]) {
      expect(source).not.toContain('/apprentice/timeclock');
    }
  });

  it('points the HVAC start-here attendance step at /lms/attendance', () => {
    expect(startHere).toContain("href: '/lms/attendance'");
    expect(startHere).toContain('Record attendance accurately');
  });

  it('does not resurrect the deleted LMSNavigation shell', () => {
    expect(lmsLayout).not.toContain('LMSNavigation');
  });
});
