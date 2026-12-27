// Training-data pipeline core: normalization, scrub gates, dedupe, splits,
// and manifest construction for the owned-model fine-tuning dataset.
//
// Design rules (owner standard, Dec 27 2026):
// - Success evidence is required before a pair exists at all (extractors own
//   that check); this module owns everything after a candidate is proposed.
// - A pair containing a secret or personal data is REJECTED and counted,
//   never redacted-and-shipped: a redacted pair teaches the model to emit
//   redaction-shaped output and can still leak structure.
// - The eval split is assigned by stable hash, so re-runs never move a pair
//   between training and eval. Eval pairs are sacred: never trained on.
import { createHash } from 'node:crypto';

export const PAIR_SCHEMA = 'efh.training-pair/v1';

const SECRET_PATTERNS = [
  ['private_key_block', /-----BEGIN (?:RSA |EC |OPENSSH |PGP )?PRIVATE KEY-----/],
  ['openai_style_key', /\bsk-(?:proj-)?[A-Za-z0-9_-]{20,}\b/],
  ['github_token', /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b|\bgithub_pat_[A-Za-z0-9_]{20,}\b/],
  ['aws_access_key', /\bAKIA[0-9A-Z]{16}\b/],
  ['slack_token', /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/],
  ['jwt', /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/],
  ['bearer_token', /\bBearer\s+[A-Za-z0-9._-]{20,}\b/],
  ['credential_assignment', /\b(?:password|passwd|api[_-]?key|secret|token)\s*[:=]\s*['"][^'"\s]{8,}['"]/i],
  ['supabase_service_key', /\bsb_(?:service|secret)_[A-Za-z0-9_-]{10,}\b/],
  ['stripe_key', /\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{10,}\b/],
];

const PII_PATTERNS = [
  ['email_address', /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/],
  ['ssn', /\b\d{3}-\d{2}-\d{4}\b/],
  ['us_phone', /(?:\+?1[\s.-]?)?(?:\(\d{3}\)|\d{3})[\s.-]\d{3}[\s.-]\d{4}\b/],
  ['payment_card', /\b(?:\d[ -]?){13,16}\b/],
];

// Global variant of the email pattern, for extracting every address in a
// field when the published-business-email whitelist applies (see scrubPair).
const EMAIL_PATTERN_GLOBAL = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;

export function sha256(text) {
  return createHash('sha256').update(String(text), 'utf8').digest('hex');
}

function normalizeText(text) {
  return String(text ?? '')
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .trim();
}

export function normalizePair(raw) {
  const pair = {
    schema: PAIR_SCHEMA,
    instruction: normalizeText(raw.instruction),
    input: normalizeText(raw.input),
    output: normalizeText(raw.output),
    source_type: String(raw.source_type || 'unknown'),
    source_id: String(raw.source_id || ''),
    outcome_evidence: raw.outcome_evidence ?? {},
    created_at: raw.created_at || null,
  };
  pair.pair_id = sha256(`${pair.source_type}:${pair.source_id}`);
  pair.content_hash = sha256(`${pair.instruction}\n---\n${pair.output}`);
  return pair;
}

// Returns { ok, findings: [{kind, pattern}] }. Any finding rejects the pair.
//
// Owner ruling (Dec 27 2026): published *business* contact emails are
// whitelisted for the website_publication source only. An email finding is
// excused only when ALL of these hold: the pair is a website_publication,
// every email address in the field is in options.publishedBusinessEmails,
// and (by that same check) the field contains no other email address
// outside the allowlist. Every secret pattern and every other PII pattern
// (ssn, us_phone, payment_card) still rejects for every source, including
// website_publication, and personal emails remain rejected everywhere.
export function scrubPair(pair, options = {}) {
  const publishedBusinessEmails =
    options.publishedBusinessEmails instanceof Set ? options.publishedBusinessEmails : null;
  const findings = [];
  const haystacks = {
    instruction: pair.instruction,
    input: pair.input,
    output: pair.output,
  };
  for (const [field, text] of Object.entries(haystacks)) {
    for (const [name, re] of SECRET_PATTERNS) {
      if (re.test(text)) findings.push({ kind: 'secret', pattern: name, field });
    }
    for (const [name, re] of PII_PATTERNS) {
      if (!re.test(text)) continue;
      if (name === 'email_address' && publishedBusinessEmails && pair.source_type === 'website_publication') {
        const addresses = text.match(EMAIL_PATTERN_GLOBAL) || [];
        if (addresses.length > 0 && addresses.every((a) => publishedBusinessEmails.has(a))) continue;
      }
      findings.push({ kind: 'pii', pattern: name, field });
    }
  }
  return { ok: findings.length === 0, findings };
}

export const DEFAULT_GATES = {
  minInstructionChars: 20,
  minOutputChars: 200,
  // 128K chars ≈ a 32K-token training window: full site configs and large
  // diffs stay whole; anything beyond this is a document, not a pair.
  maxOutputChars: 131072,
};

// Returns a rejection reason string, or null when the pair passes size gates.
export function sizeGate(pair, gates = DEFAULT_GATES) {
  if (pair.instruction.length < gates.minInstructionChars) return 'instruction_too_short';
  if (pair.output.length < gates.minOutputChars) return 'output_too_short';
  if (pair.output.length > gates.maxOutputChars) return 'output_too_long';
  return null;
}

// Near-duplicate key: normalized instruction head + output token shingles.
export function nearDupKey(pair) {
  const tokens = pair.output.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter(Boolean);
  const shingles = new Set();
  for (let i = 0; i + 3 <= tokens.length; i += 3) {
    shingles.add(tokens.slice(i, i + 3).join(' '));
  }
  const sample = [...shingles].sort().slice(0, 24).join('|');
  return sha256(`${pair.instruction.toLowerCase().slice(0, 160)}::${sample}`);
}

// Deterministic split: stable across re-runs, ~evalPercent to eval.
export function assignSplit(pair, evalPercent = 12) {
  const bucket = parseInt(pair.content_hash.slice(0, 4), 16) % 100;
  return bucket < evalPercent ? 'eval' : 'training';
}

export function dedupePairs(pairs) {
  const seenContent = new Set();
  const seenNear = new Set();
  const kept = [];
  const rejected = [];
  for (const pair of pairs) {
    if (seenContent.has(pair.content_hash)) {
      rejected.push({ pair, reason: 'duplicate_exact' });
      continue;
    }
    const near = nearDupKey(pair);
    if (seenNear.has(near)) {
      rejected.push({ pair, reason: 'duplicate_near' });
      continue;
    }
    seenContent.add(pair.content_hash);
    seenNear.add(near);
    kept.push(pair);
  }
  return { kept, rejected };
}

function lengthStats(values) {
  if (!values.length) return { count: 0, min: 0, p50: 0, p90: 0, max: 0, mean: 0 };
  const sorted = [...values].sort((a, b) => a - b);
  const pick = (p) => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))];
  const mean = Math.round(values.reduce((a, b) => a + b, 0) / values.length);
  return { count: values.length, min: sorted[0], p50: pick(0.5), p90: pick(0.9), max: sorted[sorted.length - 1], mean };
}

export function buildManifest({ pairs, rejected, generatedAt, harvest }) {
  const bySource = {};
  for (const pair of pairs) {
    const s = (bySource[pair.source_type] ??= { total: 0, training: 0, eval: 0 });
    s.total += 1;
    s[pair.split] += 1;
  }
  const rejectedByReason = {};
  for (const r of rejected) {
    const key = r.detail ? `${r.reason}:${r.detail}` : r.reason;
    rejectedByReason[key] = (rejectedByReason[key] || 0) + 1;
  }
  const dates = pairs.map((p) => p.created_at).filter(Boolean).sort();
  return {
    schema: 'efh.training-dataset-manifest/v1',
    generated_at: generatedAt,
    harvest,
    totals: {
      pairs: pairs.length,
      training: pairs.filter((p) => p.split === 'training').length,
      eval: pairs.filter((p) => p.split === 'eval').length,
      rejected: rejected.length,
    },
    by_source: bySource,
    rejected_by_reason: rejectedByReason,
    instruction_chars: lengthStats(pairs.map((p) => p.instruction.length)),
    output_chars: lengthStats(pairs.map((p) => p.output.length)),
    date_range: dates.length ? { earliest: dates[0], latest: dates[dates.length - 1] } : null,
    eval_policy: 'Eval split is hash-stable and sacred: eval pairs are never used for training.',
  };
}

// Full gate pipeline over candidate pairs. Returns { kept, rejected } where
// rejected entries are { pair, reason, detail? } — callers must persist only
// metadata for scrub rejections, never the rejected content.
export function gatePairs(candidates, gates = DEFAULT_GATES, options = {}) {
  const rejected = [];
  const survivors = [];
  for (const raw of candidates) {
    const pair = normalizePair(raw);
    const sizeReason = sizeGate(pair, gates);
    if (sizeReason) {
      rejected.push({ pair, reason: sizeReason });
      continue;
    }
    const scrub = scrubPair(pair, options);
    if (!scrub.ok) {
      const first = scrub.findings[0];
      rejected.push({ pair, reason: `${first.kind}_detected`, detail: first.pattern });
      continue;
    }
    survivors.push(pair);
  }
  const { kept, rejected: dupes } = dedupePairs(survivors);
  for (const d of dupes) rejected.push(d);
  for (const pair of kept) pair.split = assignSplit(pair);
  return { kept, rejected };
}
