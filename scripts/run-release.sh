#!/usr/bin/env bash
# An exact approved-main request only. It does not certify production.
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
if [[ $# != 2 || "$1" != --sha || ! "$2" =~ ^[a-f0-9]{40}$ ]]; then
  printf '%s\n' 'Usage: scripts/run-release.sh --sha <full approved main commit>' >&2
  exit 2
fi
node scripts/gcp/dispatch-release.mjs admin --sha "$2"
