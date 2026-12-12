#!/usr/bin/env bash
set -uo pipefail

# Run every check so one failure cannot hide a separate release blocker.
result=0
node --test scripts/verify-paris-release-source.test.mjs || result=1
node scripts/verify-paris-release-source.mjs || result=1
node scripts/test-tax-calculation-failures.mjs apps/marketing/app/api/tax/returns/calculate/route.ts || result=1
node scripts/test-tax-w2-validation.mjs apps/marketing/app/api/tax/w2/confirm/route.ts || result=1
exit "$result"
