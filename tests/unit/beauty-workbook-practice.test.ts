import { describe, expect, it } from 'vitest';
import {
  BEAUTY_PRACTICE_TARGETS,
  beautyWorkbookPractice,
  getBeautyPractice,
  getBarberPractice,
} from '@/lib/lms/beauty-workbook-practice';
import esthetics from '@/lib/lms/workbook-teaching/prestige-elevation-esthetics.json';
import nail from '@/lib/lms/workbook-teaching/prestige-elevation-nail-technology.json';
import barber from '@/data/curriculum/barber-workbook-alignment.json';

describe('authored beauty workbook practice alignment', () => {
  it('uses distinct tasks for previously repeated barber chapters', () => {
    const numbers = [15, 18, 22, 23, 24, 25, 26, 27];
    const labs = numbers.map((number) => getBarberPractice(number)!);
    expect(new Set(labs.map((lab) => lab.question)).size).toBe(numbers.length);
    expect(labs.map((lab) => lab.sectionNumber)).toEqual(numbers);
    for (const lab of labs)
      expect(barber.sections.some((section) => section.section_number === lab.sectionNumber)).toBe(
        true,
      );
  });

  it('maps applied esthetics and nail chapters to their matching competency', () => {
    for (const [applied, source] of [
      [21, 1],
      [22, 2],
      [23, 3],
      [24, 4],
      [25, 5],
      [26, 6],
      [27, 7],
      [28, 8],
    ]) {
      const lab = getBeautyPractice('prestige-elevation-esthetics', applied)!;
      expect(lab.question).toBe(
        getBeautyPractice('prestige-elevation-esthetics', source)!.question,
      );
      expect(lab.sectionNumber).toBe(applied);
      expect(esthetics.chapters.some((chapter) => chapter.number === applied)).toBe(true);
    }
    for (const [applied, source] of [
      [20, 1],
      [21, 2],
      [22, 3],
      [23, 4],
      [25, 6],
      [26, 7],
    ]) {
      expect(getBeautyPractice('prestige-elevation-nail-technology', applied)!.question).toBe(
        getBeautyPractice('prestige-elevation-nail-technology', source)!.question,
      );
      expect(nail.chapters.some((chapter) => chapter.number === applied)).toBe(true);
    }
  });

  it('provides a selectable 3D/keyboard target, substantive assignment and rubric for every authored activity', () => {
    let total = 0;
    for (const slug of [
      'prestige-elevation-barbering',
      'prestige-elevation-cosmetology',
      'prestige-elevation-esthetics',
      'prestige-elevation-nail-technology',
    ]) {
      for (let section = 1; section <= 50; section++) {
        const lab = beautyWorkbookPractice(slug, section);
        if (!lab) continue;
        total++;
        expect(
          BEAUTY_PRACTICE_TARGETS[lab.variant].some((point) => point.id === lab.targetId),
        ).toBe(true);
        expect(lab.correctIndex).toBeGreaterThanOrEqual(0);
        expect(lab.correctIndex).toBeLessThan(lab.choices.length);
        expect(lab.assignment.length).toBeGreaterThan(70);
        expect(lab.rubric).toHaveLength(3);
      }
    }
    expect(total).toBe(59);
  });

  it('does not invent a generic simulation for unsupported chapters or programs', () => {
    expect(getBeautyPractice('prestige-elevation-cosmetology', 40)).toBeNull();
    expect(getBeautyPractice('not-a-beauty-program', 1)).toBeNull();
    expect(getBarberPractice(50)).toBeNull();
    expect(getBarberPractice(NaN)).toBeNull();
  });
});
