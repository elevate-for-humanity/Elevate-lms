// @vitest-environment node
import { expect, it } from 'vitest';
import { AI_ENGINEERING as program } from '@/data/programs/ai-engineering';
import { resolveProgram, resolveSlug } from '@/lib/program-registry';
import { getTotalHoursFromBreakdown, validateProgram } from '@/lib/programs/program-schema';
import { programInstallmentTerms } from '@/lib/programs/installment-terms';

it('keeps AI Engineering selected through the full application and enrollment links', () => {
  expect(resolveProgram('ai-engineering')).toMatchObject({ active: true, formType: 'apply' });
  expect(resolveSlug(program.slug)).toBe('ai-engineering');
  expect(program.cta.applyHref).toBe('/enroll/ai-engineering');
  expect(program.lmsCourseSlug).toBe('ai-engineering-v2-20261224');
});

it('quotes the complete published course and standard self-pay terms', () => {
  expect(validateProgram(program)).toEqual([]);
  expect(getTotalHoursFromBreakdown(program)).toBe(150);
  expect(program.curriculum).toHaveLength(8);
  expect(program.curriculum.flatMap((item) => item.topics)).toHaveLength(30);
  expect(program.selfPayCost).toBe('$4,500');
  expect(programInstallmentTerms(program.slug, 450000)).toMatchObject({
    downPaymentCents: 112500, installmentCount: 3, installmentCents: 112500, cadence: 'monthly',
  });
});
