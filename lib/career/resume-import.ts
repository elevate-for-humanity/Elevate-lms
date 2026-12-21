/**
 * Resume import: parse an uploaded resume's text and merge it into the
 * learner's Resume Builder data. Merge never overwrites what the learner
 * already entered — uploaded content only adds (Elizabeth 2026-12-12:
 * "upload a resume and it adds on to the resume").
 */
export type ResumeData = {
  personal_info: { full_name: string; email: string; phone: string; location: string };
  summary: string;
  work_experience: Array<{
    title: string; company: string; location: string;
    start_date: string; end_date: string; current: boolean; description: string;
  }>;
  education: Array<{ degree: string; school: string; graduation_date: string }>;
  skills: string[];
  certifications: Array<{ name: string; issuer: string; date: string }>;
};

export const emptyResume = (): ResumeData => ({
  personal_info: { full_name: '', email: '', phone: '', location: '' },
  summary: '',
  work_experience: [],
  education: [],
  skills: [],
  certifications: [],
});

const nonBlank = (value: unknown): boolean =>
  typeof value === 'string' && value.trim().length > 0;

const rowHasContent = (row: unknown): boolean =>
  Boolean(
    row &&
      typeof row === 'object' &&
      Object.values(row as Record<string, unknown>).some(nonBlank),
  );

/**
 * Whether saved résumé data carries any real content. A stored row is
 * not by itself a résumé: an untouched builder save persists the empty
 * template, and the dashboard then told the learner "A résumé is
 * saved" over a blank form (the Dec 7, 2026 Paul McIntosh report).
 * Every "résumé saved" surface must use this predicate, never row
 * existence or object truthiness.
 */
export function resumeHasContent(data: unknown): boolean {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return false;
  const resume = data as Partial<ResumeData>;
  if (resume.personal_info && Object.values(resume.personal_info).some(nonBlank)) return true;
  if (nonBlank(resume.summary)) return true;
  if (Array.isArray(resume.skills) && resume.skills.some(nonBlank)) return true;
  return (
    (Array.isArray(resume.work_experience) && resume.work_experience.some(rowHasContent)) ||
    (Array.isArray(resume.education) && resume.education.some(rowHasContent)) ||
    (Array.isArray(resume.certifications) && resume.certifications.some(rowHasContent))
  );
}

const SECTION = /^(summary|professional summary|objective|profile|skills|technical skills|core competencies|experience|work experience|employment history|education|certifications?|licenses?)\s*:?\s*$/i;

export function parseResumeText(text: string): Partial<ResumeData> {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const out: Partial<ResumeData> = { skills: [], work_experience: [], education: [], certifications: [] };
  const email = text.match(/[\w.+-]+@[\w-]+\.[\w.]+/)?.[0] ?? '';
  const phone = text.match(/(\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}/)?.[0] ?? '';
  const zipLine = lines.find((l) => /\b[A-Z]{2}\s+\d{5}(-\d{4})?\b/.test(l)) ?? '';
  // Name: first short line that is not contact info or a heading.
  const name = lines.find(
    (l) => l.length <= 40 && !l.includes('@') && !/\d{3}/.test(l) && !SECTION.test(l) && l.split(' ').length <= 4,
  ) ?? '';
  out.personal_info = { full_name: name, email, phone, location: zipLine };

  let section = '';
  const summaryLines: string[] = [];
  for (const line of lines) {
    const heading = line.match(SECTION);
    if (heading) { section = heading[1].toLowerCase(); continue; }
    if (/summary|objective|profile/.test(section)) summaryLines.push(line);
    else if (/skill|competenc/.test(section)) {
      out.skills!.push(...line.split(/[,•·|]/).map((s) => s.trim()).filter((s) => s.length > 1 && s.length < 60));
    } else if (/certification|license/.test(section)) {
      out.certifications!.push({ name: line, issuer: '', date: line.match(/\b(19|20)\d{2}\b/)?.[0] ?? '' });
    } else if (/education/.test(section)) {
      out.education!.push({ degree: line, school: '', graduation_date: line.match(/\b(19|20)\d{2}\b/)?.[0] ?? '' });
    } else if (/experience|employment/.test(section)) {
      const last = out.work_experience![out.work_experience!.length - 1];
      if (last && /^[-•·]/.test(line)) last.description += `${last.description ? ' ' : ''}${line.replace(/^[-•·]\s*/, '')}`;
      else {
        const [title = '', company = ''] = line.split(/\s+(?:at|[-–|])\s+/);
        out.work_experience!.push({
          title: title.trim(), company: company.trim(), location: '',
          start_date: '', end_date: '', current: /present|current/i.test(line), description: '',
        });
      }
    }
  }
  out.summary = summaryLines.join(' ').slice(0, 2000);
  out.skills = [...new Set(out.skills)];
  return out;
}

export function mergeResume(existing: Partial<ResumeData> | null, imported: Partial<ResumeData>) {
  const base: ResumeData = { ...emptyResume(), ...(existing ?? {}) };
  base.personal_info = { ...emptyResume().personal_info, ...(existing?.personal_info ?? {}) };
  const added = { skills: 0, work_experience: 0, education: 0, certifications: 0, fields: 0 };
  for (const key of ['full_name', 'email', 'phone', 'location'] as const) {
    if (!base.personal_info[key] && imported.personal_info?.[key]) {
      base.personal_info[key] = imported.personal_info[key];
      added.fields += 1;
    }
  }
  if (!base.summary && imported.summary) { base.summary = imported.summary; added.fields += 1; }
  const dedupe = <T,>(rows: T[], incoming: T[] | undefined, key: (r: T) => string) => {
    const seen = new Set(rows.map((r) => key(r).toLowerCase()));
    let n = 0;
    for (const row of incoming ?? []) {
      if (!seen.has(key(row).toLowerCase())) { rows.push(row); seen.add(key(row).toLowerCase()); n += 1; }
    }
    return n;
  };
  added.skills = dedupe(base.skills, imported.skills, (s) => s);
  added.work_experience = dedupe(base.work_experience, imported.work_experience, (r) => `${r.title}|${r.company}`);
  added.education = dedupe(base.education, imported.education, (r) => r.degree);
  added.certifications = dedupe(base.certifications, imported.certifications, (r) => r.name);
  return { resume: base, added };
}
