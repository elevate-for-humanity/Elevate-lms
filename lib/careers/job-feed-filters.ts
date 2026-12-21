export const jobExperienceOptions = {
  'no-experience': 'No experience required',
  'entry-level': 'Entry level',
  experienced: 'Experienced',
  unspecified: 'Not specified',
} as const;

export type JobExperienceFilter = keyof typeof jobExperienceOptions;
export const employerExperienceOptions = ['no-experience', 'entry-level', 'experienced'] as const;
export type EmployerExperienceLevel = typeof employerExperienceOptions[number];

export function readEmployerExperience(value: FormDataEntryValue | null): EmployerExperienceLevel | null {
  if (value === null || value === '') return null;
  if (typeof value === 'string' && employerExperienceOptions.some((option) => option === value)) {
    return value as EmployerExperienceLevel;
  }
  throw new Error('Select a valid experience level.');
}

type QueryValue = string | string[] | undefined;
type ExperienceFields = {
  experience_level?: string | null;
  title?: string | null;
  requirements?: string | null;
  description?: string | null;
};

function one(value: QueryValue): string {
  return typeof value === 'string' ? value : '';
}

export function readJobFeedFilters(params: { location?: QueryValue; experience?: QueryValue }) {
  const location = normalizeJobLocation(one(params.location));
  const experience = one(params.experience);
  return {
    location,
    experience: Object.prototype.hasOwnProperty.call(jobExperienceOptions, experience)
      ? experience as JobExperienceFilter
      : undefined,
  };
}

// Reject wildcard or unrelated syntax before building the location pattern.
export function normalizeJobLocation(value: string): string {
  const trimmed = value.slice(0, 80).trim().replace(/\s+/g, ' ');
  return /\p{L}/u.test(trimmed) && /^[\p{L}\p{N} ,.'’-]+$/u.test(trimmed) ? trimmed : '';
}

const normalize = (value?: string | null) =>
  (value ?? '').normalize('NFKC').toLowerCase().replace(/[\u2010-\u2015_-]/g, ' ').trim();

export function classifyJobExperience(posting: ExperienceFields): JobExperienceFilter {
  const level = normalize(posting.experience_level);
  if (['none', 'no experience', 'no experience required', 'no prior experience'].includes(level)) return 'no-experience';
  if (['entry', 'entry level', 'beginner', 'junior'].includes(level)) return 'entry-level';
  if (['experienced', 'mid', 'mid level', 'intermediate', 'senior', 'senior level', 'lead', 'expert', 'executive'].includes(level)) return 'experienced';

  const title = normalize(posting.title);
  const text = [title, normalize(posting.requirements), normalize(posting.description)].join('\n');
  const noExperienceRule = /\bno (?:prior |previous |work )?experience (?:is )?(?:required|necessary|needed)\b/g;
  const experienceText = text.replace(noExperienceRule, '');
  const noExperience = experienceText !== text;
  const entryLevel = /\bentry level\b/.test(title) || /\b(?:this (?:is an? )?|an? )entry level (?:job|position|role|opportunity)\b/.test(text) || /^junior\b(?!\s+(?:high|school))/.test(title);
  const experiencedTitle = /^experienced\b|^senior level\b/.test(title);
  const requiredExperience = experiencedTitle ||
    /\b(?:previous|prior|professional|relevant|related|work) experience (?:is )?required\b/.test(experienceText) ||
    /\b(?:minimum(?: of)?|at least)\s+(?:[1-9]\d*|one|two|three|four|five)\+?\s+years?\b[^.\n]{0,32}\bexperience\b/.test(experienceText) ||
    /\b(?:[1-9]\d*|one|two|three|four|five)\+?\s+years?\b[^.\n]{0,32}\bexperience\b\s*(?:is )?required\b/.test(text);
  if (noExperience && requiredExperience) return 'unspecified';
  if (noExperience) return 'no-experience';
  if (requiredExperience) return 'experienced';
  if (entryLevel && !/\b(?:not (?:an? )?|non )entry level\b/.test(text)) return 'entry-level';
  return 'unspecified';
}

// Read every necessary page in stable order, stopping only after the filtered
// result cap is filled or the source is exhausted.
export async function takeMatchingJobPages<T>(
  readPage: (offset: number, limit: number) => Promise<T[]>,
  matches: (posting: T) => boolean,
  limit: number,
  pageSize = 100,
): Promise<T[]> {
  const result: T[] = [];
  for (let offset = 0; result.length < limit; offset += pageSize) {
    const page = await readPage(offset, pageSize);
    for (const posting of page) {
      if (matches(posting)) result.push(posting);
      if (result.length === limit) return result;
    }
    if (page.length < pageSize) break;
  }
  return result;
}

export type CareerSearchFilters = ReturnType<typeof readCareerSearchFilters>;
export function readCareerSearchFilters(params: Record<string, string | string[] | undefined>) {
  const basic = readJobFeedFilters(params);
  const money = (value: QueryValue) => typeof value === 'string' && /^\d+(?:\.\d{1,2})?$/.test(value) && Number(value) > 0 && Number(value) <= 10000000 ? Number(value) : undefined;
  return { ...basic,
    location: /^\d{5}$/.test(one(params.location)) ? one(params.location) : basic.location,
    query: one(params.query).slice(0, 100).trim(),
    minPay: money(params.minPay), maxPay: money(params.maxPay),
    payPeriod: one(params.payPeriod) === 'hour' ? 'hour' as const : 'year' as const,
  };
}

const stateNames = Object.fromEntries(('AL=Alabama|AK=Alaska|AZ=Arizona|AR=Arkansas|CA=California|CO=Colorado|CT=Connecticut|DE=Delaware|DC=District of Columbia|FL=Florida|GA=Georgia|HI=Hawaii|ID=Idaho|IL=Illinois|IN=Indiana|IA=Iowa|KS=Kansas|KY=Kentucky|LA=Louisiana|ME=Maine|MD=Maryland|MA=Massachusetts|MI=Michigan|MN=Minnesota|MS=Mississippi|MO=Missouri|MT=Montana|NE=Nebraska|NV=Nevada|NH=New Hampshire|NJ=New Jersey|NM=New Mexico|NY=New York|NC=North Carolina|ND=North Dakota|OH=Ohio|OK=Oklahoma|OR=Oregon|PA=Pennsylvania|RI=Rhode Island|SC=South Carolina|SD=South Dakota|TN=Tennessee|TX=Texas|UT=Utah|VT=Vermont|VA=Virginia|WA=Washington|WV=West Virginia|WI=Wisconsin|WY=Wyoming').split('|').map(pair => {const [code,name] = pair.split('='); return [name.toLowerCase(),code.toLowerCase()];}));
/** Match a single posted location, normalizing state names without broad substring matches. */
export function matchesCareerLocation(posted: string | null | undefined, requested: string): boolean {
  if (!requested) return true;
  const tokens = (value: string): string[] => {
    const parts = value.normalize('NFKC').toLowerCase().split(',').map(part=>part.trim());
    const last = parts.length - 1;
    parts[last] = stateNames[parts[last]] ?? parts[last];
    return parts.join(' ').match(/[\p{L}\p{N}]+/gu) ?? [];
  };
  return (posted ?? '').split(';').some(location => {
    const words = tokens(location);
    return tokens(requested).every(word => words.includes(word));
  });
}

export function matchesCareerSearch(posting: ExperienceFields & { salary_range?: string | null; location?: string | null }, filters: CareerSearchFilters): boolean {
  if (filters.experience && classifyJobExperience(posting) !== filters.experience) return false;
  if (filters.query) {
    const words = normalize(filters.query).split(/\s+/);
    const text = normalize([posting.title, posting.description, posting.requirements].join(' '));
    if (!words.every(word => text.includes(word))) return false;
  }
  if (filters.minPay !== undefined || filters.maxPay !== undefined) {
    if (filters.minPay !== undefined && filters.maxPay !== undefined && filters.minPay > filters.maxPay) return false;
    const text = posting.salary_range ?? '';
    const period = /(?:per\s*|\/)hour|hourly|\/hr\b/i.test(text) ? 'hour' : /(?:per\s*|\/)year|annual|yearly|\/yr\b/i.test(text) ? 'year' : null;
    const amounts = Array.from(text.matchAll(/\$\s*([\d,]+(?:\.\d+)?)/g), match => Number(match[1].replaceAll(',', '')));
    if (period !== filters.payPeriod || !amounts.length || amounts.some(value => !Number.isFinite(value))) return false;
    const lower = Math.min(...amounts), upper = Math.max(...amounts);
    if (filters.minPay !== undefined && upper < filters.minPay) return false;
    if (filters.maxPay !== undefined && lower > filters.maxPay) return false;
  }
  return true;
}
