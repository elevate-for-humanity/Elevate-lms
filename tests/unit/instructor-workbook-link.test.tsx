import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import AssignedLearningMaterials from '@/components/lms/AssignedLearningMaterials';

describe('instructor workbook access cards', () => {
  const book = { id: 'hvac', title: 'HVAC Illustrated Workbook', href: '/workbooks/hvac-epa608-guided-practice' };

  it('preserves the normal workbook link for an authorized account', () => {
    const html = renderToStaticMarkup(<AssignedLearningMaterials workbooks={[book]} />);
    expect(html).toContain('Open interactive workbook');
    expect(html).toContain(book.href);
  });

  it('shows the agreement path instead of sending an unsigned instructor to a 404', () => {
    const html = renderToStaticMarkup(<AssignedLearningMaterials workbooks={[{
      ...book, href: '/program-holder/curriculum-license', actionLabel: 'Review instructor agreement',
      accessNotice: 'Your current agreement is required.',
    }]} />);
    expect(html).toContain('Review instructor agreement');
    expect(html).toContain('/program-holder/curriculum-license');
    expect(html).not.toContain(book.href);
  });

  it('shows the blocked reason without exposing an unverified workbook link', () => {
    const html = renderToStaticMarkup(<AssignedLearningMaterials workbooks={[{
      ...book, hideAction: true, accessNotice: 'Workbook access could not be verified.',
    }]} />);
    expect(html).toContain('Workbook access could not be verified.');
    expect(html).not.toContain(book.href);
  });
});
