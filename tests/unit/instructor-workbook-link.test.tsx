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
    expect(html).not.toMatch(/<button[^>]+disabled/);
  });

  it('shows the workbook with a disabled button before signature, not a link to a draft or 404', () => {
    const html = renderToStaticMarkup(<AssignedLearningMaterials workbooks={[{
      ...book, locked: true, accessNotice: 'Your current agreement is required.',
    }]} />);
    expect(html).toContain(book.title);
    expect(html).toMatch(/<button[^>]+disabled/);
    expect(html).toContain('Open interactive workbook');
    expect(html).toContain('Your current agreement is required');
    expect(html).not.toContain(book.href);
    expect(html).not.toContain('/program-holder/curriculum-license');
  });

  it('shows the blocked reason without exposing an unverified workbook link', () => {
    const html = renderToStaticMarkup(<AssignedLearningMaterials workbooks={[{
      ...book, locked: true, accessNotice: 'Workbook access could not be verified.',
    }]} />);
    expect(html).toContain('Workbook access could not be verified.');
    expect(html).toMatch(/<button[^>]+disabled/);
    expect(html).not.toContain(book.href);
  });
});
