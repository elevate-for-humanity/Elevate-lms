import { describe, it, expect } from 'vitest';
import {
  NAV_ITEMS,
  findDuplicateNavHrefs,
  groupNavSubItemsByHeader,
  getNavCategoryLabel,
} from '@/lib/navigation';

describe('NAV_ITEMS structure', () => {
  it('has unique top-level ids', () => {
    const ids = NAV_ITEMS.map((i) => i.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('has no duplicate leaf hrefs across top-level sections', () => {
    const dupes = findDuplicateNavHrefs(NAV_ITEMS);
    if (dupes.length > 0) {
      console.info('Duplicate nav hrefs:', dupes);
    }
    expect(dupes).toEqual([]);
  });

  it('keeps program choices flat without nested category accordions', () => {
    const programs = NAV_ITEMS.find(i => i.id === 'programs');
    expect(programs?.subItems?.some(item => item.name === 'Healthcare')).toBe(true);
    expect(programs?.subItems?.some(item => item.isHeader)).toBe(false);
    // The section landing link is separate from the ten flat program choices.
    expect(programs?.subItems?.filter(item => item.isSectionLink)).toHaveLength(1);
    expect(programs?.subItems?.filter(item => !item.isSectionLink).length).toBeLessThanOrEqual(10);
    for (const href of ['/programs/barber-apprenticeship', '/programs/cosmetology-apprenticeship', '/programs/esthetician-apprenticeship', '/programs/nail-technician-apprenticeship']) {
      expect(programs?.subItems?.some(item => item.href === href)).toBe(true);
    }
  });

  it('includes core main menu sections', () => {
    const names = NAV_ITEMS.map((i) => i.name);
    expect(names).toContain('Programs');
    expect(names).toContain('Apprenticeships');
    expect(names).toContain('Funding');
    expect(names).toContain('Partners');
    expect(names).toContain('Resources');
    expect(names).toContain('About');
  });

  it('does not promote withdrawn bookkeeping or financial-literacy enrollment in public menus', () => {
    const hrefs = NAV_ITEMS.flatMap(item => [item.href, ...(item.subItems ?? []).map(child => child.href)]);
    expect(hrefs).not.toContain('/programs/bookkeeping');
    expect(hrefs).not.toContain('/programs/financial-literacy');
  });

  it('includes support resources in the Resources dropdown', () => {
    const resources = NAV_ITEMS.find((i) => i.id === 'resources');
    const hrefs = (resources?.subItems ?? []).filter((s) => !s.isHeader).map((s) => s.href);
    expect(hrefs).toContain('/faq');
  });
});
