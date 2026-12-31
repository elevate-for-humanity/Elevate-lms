import {
  WEBSITE_INTERVIEW_QUESTIONS,
  type WebsiteInterviewAnswers,
} from './interview';

/**
 * Live site-profile derivation for the chat interview surface.
 *
 * The profile is a presentation of the SAME answers record the guided form
 * collects and the generator consumes — nothing here stores or invents data.
 * Option values resolve back to their customer-facing labels through the one
 * question set, and the tagline draft is composed only from answers the
 * customer has actually given.
 */

export type WebsiteProfileField = {
  key: string;
  label: string;
  value: string | null;
};

/** Resolve a stored option value to the label the customer picked. */
export function websiteAnswerLabel(key: string, value: string | undefined): string | null {
  if (!value?.trim()) return null;
  const question = WEBSITE_INTERVIEW_QUESTIONS.find((entry) => entry.key === key);
  const option = question?.options?.find((entry) => entry.value === value);
  return option ? option.label : value;
}

const PROFILE_FIELD_KEYS: Array<{ key: string; label: string }> = [
  { key: 'businessName', label: 'Business name' },
  { key: 'siteOwnerType', label: 'Website for' },
  { key: 'siteFormat', label: 'Site format' },
  { key: 'industry', label: 'Industry & difference' },
  { key: 'audience', label: 'Audience' },
  { key: 'goal', label: 'First goal' },
  { key: 'services', label: 'Services' },
  { key: 'contactPath', label: 'Next step for visitors' },
  { key: 'locations', label: 'Locations' },
  { key: 'contacts', label: 'Contact channels' },
  { key: 'domain', label: 'Domain' },
];

/** The fields the live profile panel renders, in the order a customer meets them. */
export function getWebsiteProfileFields(answers: WebsiteInterviewAnswers): WebsiteProfileField[] {
  return PROFILE_FIELD_KEYS.map(({ key, label }) => ({
    key,
    label,
    value: websiteAnswerLabel(key, answers[key]),
  }));
}

function firstClause(text: string, maxLength: number): string {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  if (!cleaned) return '';
  const clause = cleaned.split(/(?<=[.!?])\s+| — | – |; /)[0].trim().replace(/[.!?]+$/, '');
  if (clause.length <= maxLength) return clause;
  const cut = clause.slice(0, maxLength);
  const lastSpace = cut.lastIndexOf(' ');
  return `${(lastSpace > 40 ? cut.slice(0, lastSpace) : cut).trim()}…`;
}

/**
 * Draft a tagline from the answers given so far — the way Wix's profile panel
 * rewrites its tagline after every answer. The draft is a starting point the
 * customer edits freely; it is composed only from their own words, and it is
 * empty until there is something true to compose from.
 */
export function draftWebsiteTagline(answers: WebsiteInterviewAnswers): string {
  const name = (answers.businessName || '').trim();
  const industry = firstClause(answers.industry || '', 84);
  if (industry) {
    const clause = industry.charAt(0).toUpperCase() + industry.slice(1);
    if (name && !clause.toLowerCase().includes(name.toLowerCase())) {
      return `${name} — ${clause.charAt(0).toLowerCase()}${clause.slice(1)}`;
    }
    return clause;
  }
  const goal = firstClause(answers.goal || '', 84);
  if (name && goal) return `${name} — ${goal.charAt(0).toLowerCase()}${goal.slice(1)}`;
  return '';
}
