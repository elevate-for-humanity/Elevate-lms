import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { TenantJournal } from '@/components/tenant/TenantInteractiveSections';

describe('TenantJournal dates and article links', () => {
  it('shows the publication month and year and links the heading to the full article', () => {
    render(<TenantJournal accent="#123327" content={{
      title: 'From the Legacy Journal',
      items: [
        { title: 'Turn Vision Into Priorities Your Team Can Execute', category: 'Strategy & Goals', date: '2026-12-01', articleHref: '/legacy-journal/turn-vision-into-priorities-your-team-can-execute', excerpt: 'A strong vision becomes useful.', image: '', href: '/contact', buttonText: '' },
        { title: 'The 90-Day Business Transformation Blueprint', category: 'Strategy & Goals', date: '2026-11-20', articleHref: '/legacy-journal/90-day-business-transformation-blueprint', excerpt: 'Real change takes focus.', image: '', href: '/legacy-journal/90-day-business-transformation-blueprint', buttonText: 'Read more →' },
        { title: 'Undated Perspective', category: 'Operations & Growth', excerpt: 'No date on this record.', image: '', href: '/contact', buttonText: '' },
      ],
    }} />);
    const december = screen.getByText('December 2026');
    expect(december.tagName).toBe('TIME');
    expect(december.getAttribute('datetime')).toBe('2026-12-01');
    expect(screen.getByText('November 2026').getAttribute('datetime')).toBe('2026-11-20');
    const headingLink = screen.getByRole('link', { name: 'Turn Vision Into Priorities Your Team Can Execute' });
    expect(headingLink.getAttribute('href')).toBe('/legacy-journal/turn-vision-into-priorities-your-team-can-execute');
    // The pre-existing contact action on feed entries is untouched.
    expect(screen.getAllByRole('link', { name: 'Discuss this topic →' })).toHaveLength(2);
    // An entry with no date in its record renders no date element.
    expect(screen.queryByText('Undated Perspective')?.closest('article')?.querySelector('time')).toBeNull();
  });
});
