'use client';

import { getBeautyPractice } from '@/lib/lms/beauty-workbook-practice';
import BeautyPracticeActivity, { type BeautyPracticeProps } from './BeautyPracticeActivity';

export default function BeautyWorkbookSimulator({
  slug,
  sectionNumber = 1,
  ...props
}: BeautyPracticeProps & { slug: string; sectionNumber?: number }) {
  const lab = getBeautyPractice(slug, sectionNumber);
  return lab ? <BeautyPracticeActivity key={lab.id} lab={lab} {...props} /> : null;
}
