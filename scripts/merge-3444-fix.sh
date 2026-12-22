#!/usr/bin/env bash
set -euo pipefail

echo "== merge-3444-fix start =="
git config user.email "41898282+github-actions[bot]@users.noreply.github.com"
git config user.name "github-actions[bot]"

git fetch origin main --no-tags
if git merge --no-commit --no-ff origin/main; then
  echo "merge: clean"
else
  echo "merge: conflicts (expected)"
fi

echo "--- unmerged ---"
git ls-files -u

# 1) hvac-workbook-contract.ts - both sides made the identical JSON import change
git checkout --theirs -- lib/lms/hvac-workbook-contract.ts 2>/dev/null || true
grep -q "with { type: 'json' }" lib/lms/hvac-workbook-contract.ts || { echo "FAIL: json import missing"; exit 1; }

# 2) student-career-resume.spec.ts - main's version supersedes (route poll + 30s wait)
git checkout --theirs -- tests/e2e/student-career-resume.spec.ts 2>/dev/null || true
grep -q "Resume Builder navigation did not reach its canonical route" tests/e2e/student-career-resume.spec.ts || { echo "FAIL: spec is not main's version"; exit 1; }

# 3) ci.yml - start from main's copy, re-add PR 3444's two insertions
git checkout --theirs -- .github/workflows/ci.yml 2>/dev/null || true

python3 - <<'PY'
p = ".github/workflows/ci.yml"
s = open(p, encoding="utf-8").read()
anchor = "        run: node --test tests/worker/course-preview-identity.test.mjs\n"
block = (
    "      - name: Enrollment exam and voucher compatibility regressions\n"
    "        if: ${{ !cancelled() && steps.dependencies.outcome == 'success' }}\n"
    "        run: |\n"
    "          node --test tests/database/enrollment-exam-guards.test.mjs\n"
    "          pnpm exec vitest run tests/unit/verified-exam-checkout.test.ts --environment node\n"
    "          pnpm exec vitest run tests/unit/verified-exam-booking.test.tsx tests/unit/testing-appointment-picker.test.tsx\n"
)
add2 = "          tests/unit/enrollment-exam-boundaries.test.ts\n"
a2 = "          tests/unit/voucher-remittance-evidence.test.ts\n"

if "Enrollment exam and voucher compatibility regressions" not in s:
    assert s.count(anchor) == 1, "anchor count: %d" % s.count(anchor)
    s = s.replace(anchor, anchor + block, 1)

if "tests/unit/enrollment-exam-boundaries.test.ts" not in s:
    assert s.count(a2) == 1, "anchor2 count: %d" % s.count(a2)
    s = s.replace(a2, a2 + add2, 1)

open(p, "w", encoding="utf-8").write(s)
print("ci.yml patched")
PY

if [ -n "$(git ls-files -u)" ]; then
  echo "FAIL: unresolved conflicts remain"
  git ls-files -u
  exit 1
fi

git rm --quiet --ignore-unmatch scripts/merge-3444-fix.sh .github/workflows/m3444.yml
git add -A
git diff --cached --stat
git commit -m "Merge main into PR 3444 branch; resolve ci.yml and E2E spec conflicts"
git push origin "HEAD:fix/enrollment-exam-validation-20261221"
echo "PUSHED $(git rev-parse HEAD)"
