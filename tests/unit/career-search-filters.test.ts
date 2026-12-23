import { expect, it } from 'vitest';
import { readCareerSearchFilters, matchesCareerLocation, matchesCareerSearch } from '@/lib/careers/job-feed-filters';
it('requires local text tokens and accepts ZIP without matching other cities',()=>{
 expect(readCareerSearchFilters({location:'46204'}).location).toBe('46204');
 expect(matchesCareerLocation('Indianapolis, IN','Indianapolis, IN')).toBe(true);
 expect(matchesCareerLocation('Indianapolis, Indiana','Indianapolis, IN')).toBe(true);
 expect(matchesCareerLocation('Buffalo, New York','New York, NY')).toBe(false);
 expect(matchesCareerLocation('Phoenix, Arizona','Indianapolis, IN')).toBe(false);
 expect(matchesCareerLocation('Indianapolis, Indiana','IN')).toBe(true);
});
it('filters overlapping advertised pay ranges without guessing hourly versus annual',()=>{
 const filters=readCareerSearchFilters({minPay:'25',maxPay:'35',payPeriod:'hour'});
 expect(matchesCareerSearch({salary_range:'$30 - $40 Per Hour'},filters)).toBe(true);
 expect(matchesCareerSearch({salary_range:'$20 - $24 Per Hour'},filters)).toBe(false);
 expect(matchesCareerSearch({salary_range:'$30 - $40'},filters)).toBe(false);
 expect(matchesCareerSearch({salary_range:'$30,000 - $40,000 Per Year'},filters)).toBe(false);
 expect(matchesCareerSearch({salary_range:'$30 Per Hour'},readCareerSearchFilters({minPay:'35',maxPay:'25',payPeriod:'hour'}))).toBe(false);
});
it('combines explicit experience with requested occupational keywords',()=>{
 const f=readCareerSearchFilters({query:'HVAC helper',experience:'no-experience'});
 expect(matchesCareerSearch({title:'HVAC helper',description:'No experience required.'},f)).toBe(true);
 expect(matchesCareerSearch({title:'HVAC helper',description:'At least two years experience required.'},f)).toBe(false);
 expect(matchesCareerSearch({title:'Sales helper',description:'No experience required.'},f)).toBe(false);
});
