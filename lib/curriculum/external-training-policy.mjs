// Apply the same rule to catalog data, blueprint imports and staff actions.
// Restrict known intermediaries by certificate path, never by issuer alone.
const blockedPaths = /(?:^|[^a-z0-9-])grow\.google\/(?:intl\/[^/]+\/)?certificates\/(?:it-support|cybersecurity|data-analytics|project-management|ai-essentials|ux-design)(?:[/?#\s]|$)/i;
const fields = [
  'provider', 'partner_name', 'title', 'url', 'external_url', 'activation_url', 'launch_url',
  'description', 'credential_type', 'credential_name', 'enrollment_instructions',
  'login_instructions', 'support_included', 'fee_label', 'provider_course_id', 'notes',
];

export function isRestrictedTrainingText(value) {
  // The catalog stores support_included as JSON, sometimes nested.
  if (value && typeof value === 'object') value = JSON.stringify(value);
  if (typeof value !== 'string') return false;
  let text = value;
  for (let depth = 0; depth <= 3; depth++) {
    text = text.normalize('NFKC').toLowerCase()
      .replace(/&#(x[0-9a-f]+|[0-9]+);?/gi, (match, code) => {
        const n = code[0] === 'x' ? parseInt(code.slice(1), 16) : Number(code);
        return n > 0 && n < 128 ? String.fromCharCode(n) : match;
      }).replace(/[\u200b-\u200f\ufeff]/g, '');
    if ((text.includes('coursera') || /\bcour[.\s_-]*sera\b/i.test(text)) || blockedPaths.test(text)) return true;
    const decoded = text.replace(/%([0-9a-f]{2})/gi, (_, byte) => String.fromCharCode(parseInt(byte, 16)));
    if (decoded === text) break;
    text = decoded;
  }
  return false;
}

export function isBlockedExternalTraining(course) {
  if (Array.isArray(course)) return course.some(isBlockedExternalTraining);
  return fields.some(field => isRestrictedTrainingText(course?.[field]));
}
