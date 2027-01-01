#!/usr/bin/env node
/**
 * CI-only runner for the full-catalog student-view audit.
 *
 * Design (Elizabeth Greene, December 27, 2026):
 * - Credentials come ONLY from the CI job's protected environment at run
 *   time. This repository stores only the variable NAMES, never values:
 *     QA_SUPABASE_URL                 (public URL of the QA project)
 *     QA_SUPABASE_SERVICE_ROLE_KEY    (QA project's service-role key,
 *                                      bound to the protected GitHub
 *                                      environment, masked by Actions)
 * - The production service-role key is never used by this runner, in CI
 *   or locally. There is no local env-file credential source.
 * - Hard pre-flight, ALL must pass or the run exits BEFORE any learner
 *   is created:
 *     (a) running in CI (CI=true and GITHUB_ACTIONS=true);
 *     (b) both QA variables exist and are non-empty;
 *     (c) the Supabase project ref parsed from QA_SUPABASE_URL equals the
 *         approved non-production QA project ref, and is not production;
 *     (d) the QA project answers an Auth health check with the QA key
 *         (proves the key belongs to that project; value never printed).
 * - Local runs never provision anything: they print a clear NOT RUN
 *   result and exit with code 3.
 *
 * Exit codes: 0 = pre-flight passed (later audit stages may still fail);
 * 2 = pre-flight refusal; 3 = NOT RUN (not in CI).
 */

const APPROVED_QA_PROJECT_REF = 'isdgjcdabhxxozarmxta'; // elevate-lms-qa
const PRODUCTION_PROJECT_REF = 'cuxzzpsyufcewtmicszk'; // elevate (production)
const REQUIRED_VARS = ['QA_SUPABASE_URL', 'QA_SUPABASE_SERVICE_ROLE_KEY'];

function refuse(message) {
  process.stderr.write(`[student-view-audit] REFUSING TO RUN: ${message}\n`);
  process.stderr.write('[student-view-audit] No learner was created. Nothing was provisioned.\n');
  process.exit(2);
}

async function main() {
  // (a) CI check — local runs are a clear NOT RUN, never a quiet skip.
  const inCI = process.env.CI === 'true' && process.env.GITHUB_ACTIONS === 'true';
  if (!inCI) {
    process.stdout.write(
      'STUDENT-VIEW AUDIT: NOT RUN — this audit runs only in CI against the isolated QA ' +
        'environment (protected GitHub environment: student-view-audit-qa). ' +
        'Local runs never use a production key and never provision a learner.\n',
    );
    process.exit(3);
  }

  // (b) Both QA variables exist. Names only — values are never printed.
  const missing = REQUIRED_VARS.filter((name) => !process.env[name] || !process.env[name].trim());
  if (missing.length > 0) {
    refuse(`missing required QA variable(s): ${missing.join(', ')}`);
  }

  // (c) Project identity: the URL must name the approved QA project.
  let url;
  try {
    url = new URL(process.env.QA_SUPABASE_URL);
  } catch {
    refuse('QA_SUPABASE_URL is not a valid URL');
  }
  const hostMatch = url.hostname.match(/^([a-z0-9]+)\.supabase\.co$/);
  if (!hostMatch) {
    refuse(`QA_SUPABASE_URL host is not a Supabase project host: ${url.hostname}`);
  }
  const ref = hostMatch[1];
  if (ref === PRODUCTION_PROJECT_REF) {
    refuse('QA_SUPABASE_URL points at the PRODUCTION project. This audit never runs against production.');
  }
  if (ref !== APPROVED_QA_PROJECT_REF) {
    refuse(
      `QA_SUPABASE_URL project ref ${ref} is not the approved isolated QA project ` +
        `(${APPROVED_QA_PROJECT_REF}, elevate-lms-qa). Stop and report — do not substitute another project.`,
    );
  }

  // (d) The QA key must belong to the QA project: Auth health check.
  // The key travels only in the apikey header; it is never logged.
  let health;
  try {
    health = await fetch(`${url.origin}/auth/v1/health`, {
      headers: { apikey: process.env.QA_SUPABASE_SERVICE_ROLE_KEY },
      signal: AbortSignal.timeout(15_000),
    });
  } catch (error) {
    refuse(`QA project Auth health check could not be reached (${error.name}).`);
  }
  if (!health.ok) {
    refuse(`QA project Auth health check returned ${health.status}; the QA key was not accepted for this project.`);
  }

  process.stdout.write(
    `[student-view-audit] Pre-flight passed: CI confirmed, QA variables present, ` +
      `project is the approved isolated QA project (elevate-lms-qa), QA key accepted.\n`,
  );
  process.stdout.write(
    '[student-view-audit] Next stages (provision disposable QA learner, run the student-view ' +
      'walk, verify cleanup) run only from the workflow steps that follow this pre-flight.\n',
  );
}

await main();
