'use client';

import { getBarberPractice } from '@/lib/lms/beauty-workbook-practice';
import BeautyPracticeActivity, { type BeautyPracticeProps } from './BeautyPracticeActivity';

export default function BarberWorkbookSimulator({
  sectionNumber,
  ...props
}: BeautyPracticeProps & { sectionNumber: number }) {
  const lab = getBarberPractice(sectionNumber);
  return lab ? <BeautyPracticeActivity key={lab.id} lab={lab} {...props} /> : null;
}
