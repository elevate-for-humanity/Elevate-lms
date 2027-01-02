/**
 * lib/lms/simulations/web-development-simulation.ts
 *
 * Ship-It Lab — Review, Secure, Test, and Release — hands-on scenario simulation built on the generic
 * scenario engine (lib/lms/scenario-simulation.ts), authored for the
 * Jan 2, 2027 every-published-course simulation build-out. Stored at
 * course_lessons.content_json.experience.simulation and scored
 * server-side through the learner interactions API.
 */
import {
  SCENARIO_SIMULATOR_KEY,
  type ScenarioSimulationConfig,
} from '@/lib/lms/scenario-simulation';

export const WEB_DEV_SHIP_SIM_ID = 'web-dev-ship-lab';

export const WEB_DEV_SHIP_SIMULATION: ScenarioSimulationConfig = {
  simulator: SCENARIO_SIMULATOR_KEY,
  simId: WEB_DEV_SHIP_SIM_ID,
  "title": "Ship-It Lab — Review, Secure, Test, and Release",
  "description": "Work a junior developer's release day: review the pull request for the defects that ship breaches, make the secrets call, run the performance budget math, and release only what testing actually proved.",
  "setting": "Your team's storefront update is due to ship at 3 p.m.: a checkout tweak, a new image set, and a config change someone made 'straight in production'.",
  "badges": [
    "Web security (OWASP) fundamentals",
    "Git / code-review practice",
    "Accessibility (WCAG) awareness"
  ],
  "objectives": [
    "Code review and security",
    "Secrets and configuration",
    "Testing discipline",
    "Performance budgets",
    "Release and rollback practice"
  ],
  "instructions": [
    "One choice in this lab scores 0 outright: committing a live API key into the repository because 'we'll rotate it later' — a key in git history is a published key, and it is treated as compromised from that moment."
  ],
  "steps": [
    {
      "kind": "inspect",
      "id": "review-round",
      "title": "Pull-request review round",
      "prompt": "Judge each finding in the diff: defect that must block the merge, or fine as it stands?",
      "objective": "Code review and security",
      "items": [
        {
          "id": "innerhtml",
          "label": "User input rendering",
          "observation": "User-supplied review text is injected with innerHTML without sanitisation.",
          "defect": true
        },
        {
          "id": "alt-text",
          "label": "Image alt text",
          "observation": "New product images carry descriptive alt text written for the actual images.",
          "defect": false
        },
        {
          "id": "console-log",
          "label": "Debug code",
          "observation": "A console.log printing the full checkout object ships in the production bundle.",
          "defect": true
        },
        {
          "id": "dependency",
          "label": "Dependency",
          "observation": "A new dependency is pinned to an exact version with its licence checked.",
          "defect": false
        },
        {
          "id": "sql-string",
          "label": "Query building",
          "observation": "A search query is built by string-concatenating the user's input into SQL.",
          "defect": true
        },
        {
          "id": "focus",
          "label": "Focus style",
          "observation": "The new button keeps a visible focus style for keyboard users.",
          "defect": false
        }
      ],
      "pointsEach": 3
    },
    {
      "kind": "decide",
      "id": "secrets-call",
      "title": "The config shortcut",
      "prompt": "To unblock the release, a teammate pastes the live payments API key into the repo's config file: 'It's a private repo, and we'll rotate it next sprint.' What do you do?",
      "objective": "Secrets and configuration",
      "options": [
        "Merge it — private repo, rotation planned, release is today",
        "Block the merge: the key goes in the environment/secret store, the pasted key is treated as compromised and rotated now, and history is checked for earlier copies",
        "Merge it but open a ticket so it isn't forgotten"
      ],
      "correct": 1,
      "points": 10,
      "hardFailOptions": [
        0,
        2
      ],
      "hardFailMessage": "A secret committed to git is exposed — in history, clones, CI logs, and every fork — regardless of repo privacy, and 'later' rotation leaves the whole window open. Secrets live in the secret store; a pasted key is rotated immediately as compromised. This attempt cannot pass."
    },
    {
      "kind": "calculate",
      "id": "perf-math",
      "title": "Performance budget",
      "prompt": "The page budget is 1,600 KB total. Current page weight is 1,450 KB and the new image set adds 5 images at 48 KB each. By how many KB does the page exceed the budget?",
      "objective": "Performance budgets",
      "answer": 90,
      "unit": "KB",
      "tolerancePct": 1,
      "points": 10,
      "explanation": "Added weight: 5 × 48 = 240 KB. New total: 1,450 + 240 = 1,690 KB. Overage: 1,690 − 1,600 = 90 KB — so the image set ships compressed/resized, or something else comes out. Budgets are arithmetic, not vibes."
    },
    {
      "kind": "decide",
      "id": "prod-change-call",
      "title": "The production change",
      "prompt": "You discover the 'config change in production' was made by editing files on the server; the repo has different values. Release is in an hour. What is correct?",
      "objective": "Release and rollback practice",
      "options": [
        "Ship the repo version — production will just take it, whatever it was doing",
        "Stop: capture the production change into the repo, diff and review it like any change, then release — an undocumented production edit is an incident, not a shortcut",
        "Copy the whole production folder over the repo to be safe"
      ],
      "correct": 1,
      "points": 10
    },
    {
      "kind": "inspect",
      "id": "test-round",
      "title": "Testing evidence round",
      "prompt": "Judge each testing claim before release: real evidence the change works, or not evidence at all?",
      "objective": "Testing discipline",
      "items": [
        {
          "id": "happy-path",
          "label": "Happy path only",
          "observation": "Checkout was tested once, with a valid card, on the developer's machine, and it worked.",
          "defect": true
        },
        {
          "id": "regression",
          "label": "Regression run",
          "observation": "The automated regression suite passed on the release candidate, including the checkout and returns flows.",
          "defect": false
        },
        {
          "id": "skipped",
          "label": "Skipped test",
          "observation": "A failing payment test was marked 'skip — flaky' with no investigation, and the release notes call the suite green.",
          "defect": true
        },
        {
          "id": "mobile",
          "label": "Device check",
          "observation": "The new layout was checked on a real phone at the store's most common screen size.",
          "defect": false
        },
        {
          "id": "rollback",
          "label": "Rollback",
          "observation": "The rollback path was rehearsed on staging for this release.",
          "defect": false
        },
        {
          "id": "prod-only",
          "label": "Prod-only proof",
          "observation": "'We'll know it works when customers use it' is the plan for the edge-case refund flow.",
          "defect": true
        }
      ],
      "pointsEach": 3
    },
    {
      "kind": "decide",
      "id": "rollback-call",
      "title": "After release",
      "prompt": "Twenty minutes after release, error rates on checkout triple. The fix is not obvious. What does release discipline say?",
      "objective": "Release and rollback practice",
      "options": [
        "Debug in production while customers hit the errors — rolling back admits defeat",
        "Roll back to the last known-good release first, then debug the bad build offline with the evidence preserved",
        "Push a quick untested patch — speed matters more than process right now"
      ],
      "correct": 1,
      "points": 10
    }
  ],
  "syllabusTopics": [
    {
      "topic": "Secure code review (OWASP basics)",
      "coverage": "full",
      "note": "The review round blocks XSS, SQL string-building, and data-leaking debug code."
    },
    {
      "topic": "Secrets and configuration management",
      "coverage": "full",
      "note": "The pasted-key decision hard-fails; the production-edit step tests config-as-code discipline."
    },
    {
      "topic": "Testing and release evidence",
      "coverage": "full",
      "note": "The evidence round separates regression proof from happy-path and skipped-test claims."
    },
    {
      "topic": "Performance budgets",
      "coverage": "applied",
      "note": "The budget calculation prices the image set against the page budget in KB."
    },
    {
      "topic": "Release and rollback",
      "coverage": "applied",
      "note": "The closing step puts rollback before production debugging."
    }
  ]
};
