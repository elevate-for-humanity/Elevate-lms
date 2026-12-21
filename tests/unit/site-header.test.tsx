/**
 * Static analysis tests for the site Header component.
 * Reads the source file and verifies structural requirements.
 */
import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';

// Header lives at components/site/Header.tsx
const headerPath = path.resolve('components/site/Header.tsx');
const src = fs.readFileSync(headerPath, 'utf-8');

describe('SiteHeader', () => {
  it('file exists and has a default export', () => {
    expect(fs.existsSync(headerPath)).toBe(true);
    expect(src).toContain('export default');
  });

  it('renders a nav element', () => {
    expect(src).toContain('nav');
  });

  it('has mobile menu support via HeaderMobileMenu', () => {
    expect(src).toContain('HeaderMobileMenu');
  });

  it('has auth-aware navigation via HeaderDesktopNav', () => {
    // Header uses HeaderDesktopNav for desktop navigation which contains auth-aware links
    expect(src).toContain('HeaderDesktopNav');
    expect(src).toContain('NAV_ITEMS');
  });

  it('keeps widths that cannot fit the full navigation on the drawer', () => {
    expect(src).toContain('min-[1440px]:flex');
    expect(src).toContain('min-[1440px]:hidden');
    expect(src).toContain('compact widths use the drawer');
    expect(src).toContain('min-[1680px]:inline');
    const drawer = fs.readFileSync(path.resolve('components/site/HeaderMobileMenu.client.tsx'), 'utf-8');
    expect(drawer).toContain('window.innerWidth >= 1440');
    expect(drawer).toContain('min-[1440px]:hidden');
  });
});
