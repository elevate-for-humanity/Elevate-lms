import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const page = fs.readFileSync(path.resolve('apps/marketing/app/page.tsx'), 'utf8');
const hero = fs.readFileSync(path.resolve('components/home/PlatformHubHero.tsx'), 'utf8');
const pathways = fs.readFileSync(path.resolve('components/home/HomeCareerPathways.tsx'), 'utf8');
const funding = fs.readFileSync(path.resolve('components/home/HomeFunding.tsx'), 'utf8');

describe('homepage platform introduction', () => {
  it('preserves the main hero and prioritizes programs, apprenticeships and host shops before employer services', () => {
    expect(page.indexOf('<PlatformHubHero />')).toBeLessThan(
      page.indexOf('<HvacTrainingShowcase compact />'),
    );
    expect(page.indexOf('<HvacTrainingShowcase compact />')).toBeLessThan(
      page.indexOf('<HomeCareerPathways />'),
    );
    expect(page.indexOf('<HomeCareerPathways />')).toBeLessThan(
      page.indexOf('<HomeFeaturedHostShop />'),
    );
    expect(page.indexOf('<HomeFeaturedHostShop />')).toBeLessThan(
      page.indexOf('<HomeHowItWorks />'),
    );
    expect(page.indexOf('<HomeHowItWorks />')).toBeLessThan(
      page.indexOf('<HomeEmployerStrip />'),
    );
    expect(page).not.toContain('<HomeFunding />');
    expect(page).not.toContain('Get your taxes prepared. Start your own tax office.');
    expect(pathways).not.toContain("slug: 'hvac-technician'");
    expect(page.match(/<PlatformHubHero \/>/g)).toHaveLength(1);
  });

  it('keeps the approved career and funding introduction focused on the next enrollment step', () => {
    expect(hero).toContain('Train for your next career.');
    expect(hero).toContain('Choose a career training program or apprenticeship.');
    expect(hero).toContain('Explore Career Training');
    expect(hero).toContain('Check Funding Options');
    expect(pathways).toContain(
      'programs; eligibility and authorization are determined individually.',
    );
    expect(funding).toContain('Schedule your WorkOne orientation, then connect with Elevate.');
    expect(funding).toContain('href={WORKONE_INDY_BOOKING_URL}');
  });
});

// The visible page and recorded speech must change together; stale cached audio is not reused.
it('uses the scheduling wording in the exact funding narration and recorded asset', () => {
  const instructions = fs.readFileSync(path.resolve('content/home-introductions.ts'), 'utf8');
  const recordings = JSON.parse(fs.readFileSync(path.resolve('content/home-introduction-recordings.json'), 'utf8'));
  expect(recordings.funding.text).toMatch(/^Schedule your WorkOne orientation,/);
  expect(instructions).toContain(recordings.funding.text);
  expect(recordings.funding.src).toBe('/audio/home-introductions/funding-schedule-workone.mp3');
  expect(fs.statSync(path.resolve('public' + recordings.funding.src)).size).toBeGreaterThan(1000);
  expect(recordings.funding.text).not.toContain('Complete your WorkOne orientation');
});
