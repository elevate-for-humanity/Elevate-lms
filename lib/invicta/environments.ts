/**
 * Invicta environments — the stack a job runs against inside the
 * customer's own workspace (their GitHub repository + their Supabase
 * project).
 *
 * A workspace/job declares its stack. Where the stack is not declared,
 * it is detected from the repository's root file signals (see
 * detectInvictaEnvironment) — package.json / tsconfig / next.config /
 * Python project files / SQL / a lone index.html are unambiguous
 * signals, and anything else stays 'auto' (undetected) rather than
 * being guessed at.
 *
 * Parallel sessions (the plan catalog's parallel_sessions limit —
 * Personal 1, Pro 3, Business 10) may each run a DIFFERENT
 * environment and a different model at the same time: a session is a
 * studio run, and the environment + model are recorded per run.
 */

export type InvictaEnvironmentId =
  | 'auto'
  | 'typescript-nextjs'
  | 'typescript-node'
  | 'javascript-node'
  | 'python'
  | 'postgres-sql'
  | 'static-site';

export interface InvictaEnvironment {
  id: InvictaEnvironmentId;
  name: string;
  language: string;
  blurb: string;
}

export const INVICTA_ENVIRONMENTS: InvictaEnvironment[] = [
  {
    id: 'auto',
    name: 'Auto-detect from my repository',
    language: 'Detected',
    blurb: 'Invicta reads the stack from your repository\u2019s files when the job starts.',
  },
  {
    id: 'typescript-nextjs',
    name: 'TypeScript · Next.js',
    language: 'TypeScript',
    blurb: 'A Next.js app in TypeScript — the stack the Elevate platform itself is built on.',
  },
  {
    id: 'typescript-node',
    name: 'TypeScript · Node',
    language: 'TypeScript',
    blurb: 'A TypeScript Node project (services, CLIs, libraries).',
  },
  {
    id: 'javascript-node',
    name: 'JavaScript · Node',
    language: 'JavaScript',
    blurb: 'A JavaScript Node project, with or without a framework.',
  },
  {
    id: 'python',
    name: 'Python',
    language: 'Python',
    blurb: 'A Python project (pyproject.toml, requirements.txt, or Pipfile).',
  },
  {
    id: 'postgres-sql',
    name: 'Postgres / SQL · Supabase',
    language: 'SQL',
    blurb: 'Database work in your Supabase project — schema, migrations, queries.',
  },
  {
    id: 'static-site',
    name: 'Static site · HTML/CSS/JS',
    language: 'HTML/CSS/JS',
    blurb: 'A plain static site with no build step.',
  },
];

export const DEFAULT_INVICTA_ENVIRONMENT: InvictaEnvironmentId = 'auto';

const ENVIRONMENT_IDS = new Set<string>(INVICTA_ENVIRONMENTS.map((env) => env.id));

export function isInvictaEnvironmentId(value: unknown): value is InvictaEnvironmentId {
  return typeof value === 'string' && ENVIRONMENT_IDS.has(value);
}

export function getInvictaEnvironment(id: InvictaEnvironmentId): InvictaEnvironment {
  return INVICTA_ENVIRONMENTS.find((env) => env.id === id) ?? INVICTA_ENVIRONMENTS[0];
}

/**
 * Detect a workspace's stack from the file names at its repository
 * root. Signals are checked strongest-first; an unmatched repository
 * stays 'auto' — the honest answer is "not detected", never a guess.
 */
export function detectInvictaEnvironment(fileNames: string[]): InvictaEnvironmentId {
  const names = new Set(fileNames.map((name) => name.toLowerCase()));
  const has = (name: string) => names.has(name);
  const hasPrefix = (prefix: string) =>
    fileNames.some((name) => name.toLowerCase().startsWith(prefix));

  const hasNextConfig = hasPrefix('next.config.');
  const hasTsConfig = has('tsconfig.json');
  const hasPackageJson = has('package.json');

  if (hasNextConfig && hasTsConfig) return 'typescript-nextjs';
  if (hasNextConfig) return 'javascript-node';
  if (hasTsConfig && hasPackageJson) return 'typescript-node';
  if (hasPackageJson) return 'javascript-node';
  if (has('pyproject.toml') || has('requirements.txt') || has('pipfile') || has('setup.py')) {
    return 'python';
  }
  const hasSql = fileNames.some((name) => name.toLowerCase().endsWith('.sql'));
  if (hasSql || has('supabase')) return 'postgres-sql';
  if (has('index.html')) return 'static-site';
  return 'auto';
}
