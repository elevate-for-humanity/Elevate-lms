/**
 * Career-feed relevance for a Program Holder.
 *
 * The holder Career page used to render the first 12 active job postings
 * in the whole system for every holder — the Dec 7, 2026 sweep found the
 * same single CNA/HHA posting presented to holders in unrelated fields.
 * Jobs carry no program link, so relevance is matched from the job's own
 * text against the holder's program records. The page separates matches
 * from the general feed and labels both, instead of presenting unrelated
 * postings as if they were chosen for the holder.
 */

type JobLike = {
  title?: string | null;
  description?: string | null;
  skills_required?: string[] | null;
};

type ProgramLike = {
  title?: string | null;
  name?: string | null;
  credential_name?: string | null;
  slug?: string | null;
};

const STOPWORDS = new Set([
  'with',
  'from',
  'that',
  'this',
  'your',
  'program',
  'course',
  'training',
  'certification',
  'certificate',
  'professional',
]);

function tokens(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length >= 4 && !STOPWORDS.has(token));
}

export function jobMatchesHolderPrograms(job: JobLike, programs: ProgramLike[]): boolean {
  const haystack = [job.title || '', job.description || '', ...(job.skills_required || [])]
    .join(' ')
    .toLowerCase();
  if (!haystack.trim()) return false;
  for (const program of programs) {
    const credential = (program.credential_name || '').trim().toLowerCase();
    if (credential.length >= 4 && haystack.includes(credential)) return true;
    const titleTokens = new Set([
      ...tokens(program.title || ''),
      ...tokens(program.name || ''),
      ...tokens((program.slug || '').replace(/-/g, ' ')),
    ]);
    let hits = 0;
    for (const token of titleTokens) {
      if (new RegExp(`\\b${token}\\b`).test(haystack)) hits += 1;
      if (hits >= 2) return true;
    }
  }
  return false;
}

export function partitionJobsForHolder<T extends JobLike>(
  jobs: T[],
  programs: ProgramLike[],
): { matching: T[]; other: T[] } {
  const matching: T[] = [];
  const other: T[] = [];
  for (const job of jobs) {
    (jobMatchesHolderPrograms(job, programs) ? matching : other).push(job);
  }
  return { matching, other };
}

export async function loadHolderCareerFeed<T extends JobLike>(
  programs: ProgramLike[], readPage: (offset: number, limit: number) => Promise<T[]>,
) {
  const matching: T[] = [];
  const other: T[] = [];
  const displayLimit = 12;
  const pageSize = programs.length ? 100 : displayLimit;
  for (let offset = 0; ; offset += pageSize) {
    const jobs = await readPage(offset, pageSize);
    const page = partitionJobsForHolder(jobs, programs);
    matching.push(...page.matching.slice(0, displayLimit - matching.length));
    other.push(...page.other.slice(0, displayLimit - other.length));
    if (jobs.length < pageSize || !programs.length ||
        (matching.length === displayLimit && other.length === displayLimit)) break;
  }
  return { matching, other };
}
