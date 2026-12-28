# Elevate for Humanity

**Workforce training and registered apprenticeships, run on one platform.**

Elevate for Humanity is a workforce training and apprenticeship platform based in
Indianapolis, Indiana. This repository is the monorepo behind it: the public
website, the learning platform, the operator admin, a multi-tenant website and
course builder, an online store, an internal AI repair crew, a self-hosted AI
inference stack, and Invicta — the AI build studio that grew out of this
platform and also stands on its own.

- Website: [www.elevateforhumanity.org](https://www.elevateforhumanity.org)
- Invicta: [joininvicta.com](https://joininvicta.com)
- Registered apprenticeship sponsor (U.S. Department of Labor RAPIDS):
  program **2025-IN-132301**

---

## Who the platform serves

One account system carries every role in a training program, end to end —
application, enrollment, funding, coursework, on-the-job hours, and the
credential at the end:

- **Students and apprentices** — apply, enroll, complete coursework and
  workbooks, track hours and progress, and earn credentials.
- **Program holders** — the training organizations that deliver programs under
  Elevate: they receive their applicants, run their cohorts, and report
  progress.
- **Host shops** — the businesses where apprentices train on the job. They
  approve placements and hours and sign off on competencies.
- **Employers** — browse the program directory and job feeds and hire from the
  pipeline. Employer onboarding is free.
- **WorkOne and workforce partners** — a scoped view of the funded learners
  they case-manage.
- **Operators** — admissions, billing, compliance, and platform administration
  in the admin app.

Programs span healthcare, the skilled trades, beauty apprenticeships, and
professional skills — including CNA, Medical Assistant, Phlebotomy,
Bookkeeping, Barber, Cosmetology, Esthetician, Manicurist, HVAC, and CDL
training. Several run as DOL-registered apprenticeships under the RAPIDS
sponsorship above.

## What's in this repository

### The three apps — `apps/`

Three Next.js applications share one account system, one database, and the
libraries in `lib/`:

| App | Directory | What it is |
|-----|-----------|------------|
| Marketing | `apps/marketing` | The public platform: www.elevateforhumanity.org, program pages, the store, tenant websites, and the Invicta web app |
| Admin | `apps/admin` | admin.elevateforhumanity.org — operations, admissions, billing, compliance, and the Dev Studio |
| LMS | `apps/lms` | The learning app: dashboards and coursework for students, holders, host shops, employers, and workforce partners |

### The builders

- **Website builder** — a multi-tenant builder that publishes real websites
  for Elevate and for tenant organizations, each on its own domain, with an
  owner backend for the tenant.
- **Course builder** — authors full courses: lessons with objectives,
  quizzes, competency checks, activities, and workbooks.

### The store

The platform store sells courses, workbooks, and products. Billing runs on
**QuickBooks and PayPal** — invoicing through QuickBooks, checkout capture
through PayPal. (Stripe is not used anywhere in this platform.)

### PARIS and the crew

PARIS is the platform's internal repair engine, built into the admin app. It
detects defects, plans a repair, and works it through a governed pipeline
with a specialist crew — ELLIE (curriculum), LIZZY (logistics), and ZORA
(compliance) — claiming one job together and landing their parts against it.
Repairs are recorded in an append-only ledger, and fixes ship the same way
everything else here ships: straight to `main`, then out through the
automated release train.

### Owned AI inference — `services/`

The platform runs its own inference instead of depending on an outside
provider for its core work:

- `services/llm-cpu-worker` — the production CPU worker (llama.cpp serving a
  self-hosted open-weight model).
- `services/llm-gpu-worker` — the GPU worker (vLLM).

External models exist only as customer-selected options under a budget
governor; the platform's own work runs on the owned engine.
`scripts/training-data/` holds the pipeline that harvests the platform's own
verified, successful work into training data for that engine.

### Invicta

Invicta is the AI build studio this platform produced, and it exists in two
forms on the same code:

- **Inside Elevate** — the Dev Studio in the admin app, where PARIS and the
  crew work.
- **Standalone** — the public app at [joininvicta.com](https://joininvicta.com):
  a customer states a goal in plain language and Invicta plans and builds the
  work — websites, courses, and more — through the same job system, credit
  wallets, and subscription plans that live in `lib/invicta/`.

Invicta is a universal app: anybody can use it, for any goal they want to call
on AI for. Elevate is the platform it was built and trained on — the logic
underneath it — not a boundary around what it can do. The standalone surface
includes its own Play distribution (a Bubblewrap trusted web activity in
`apps/marketing/twa-invicta/`) and Google Play Billing for subscriptions
bought inside the app, verified server-side against Google before anything
is granted.

## How it is built and deployed

- **Stack:** Next.js 15, React 19, TypeScript, Tailwind CSS; Supabase
  (PostgreSQL, Auth, and Storage) as the data layer.
- **Monorepo:** pnpm workspaces — `apps/*` and `packages/*` (see
  `pnpm-workspace.yaml`).
- **Hosting:** Google Cloud Run. Each app serves `/api/version` reporting the
  exact build it is running.
- **Releases:** changes land directly on `main` — there is no pull-request
  workflow in this repository. An automated release train builds the three
  apps from `main`, runs the migration and verification gates, and deploys
  them together; a release is only counted when all three apps serve the
  same build.

## Repository map

```
apps/
  marketing/        Public platform, store, tenant sites, Invicta web app
  admin/            Operator admin and Dev Studio
  lms/              Learning app for every training role
lib/                Shared libraries: ai, invicta, billing, store, and more
components/         Shared UI components
packages/           Workspace packages
services/           Self-hosted inference workers (CPU and GPU)
supabase/           Database configuration and migrations
scripts/            Build, release, audit, and training-data tooling
tests/              Unit and end-to-end tests
docs/               Architecture and operations documents
infra/              Infrastructure definitions
```

## Local development

Prerequisites: Node.js 20.11.1 or later, and pnpm 10 (the exact version is
pinned in `package.json`).

```bash
git clone https://github.com/elevate-for-humanity/Elevate-lms.git
cd Elevate-lms
pnpm install
cp .env.example .env.local   # fill in your own values; never commit real credentials
pnpm dev
```

Production credentials are never stored in this repository. They live in the
platform's own secret stores and are supplied to the deployed services at
runtime.

## Security

- Row-Level Security on the database, with role-scoped access per audience —
  students see their own program, host shops their own apprentices, workforce
  partners only the learners in their scope.
- Audit logging across administrative and financial actions.
- Payment integrity is enforced server-side: an order or subscription is
  only ever settled from the payment provider's own record, never from the
  client's word.

### Protect verified release markers

The production release controller uses append-only Git tags to identify the original approved deployment. Protect those tags without changing `main` protection or the controller’s existing credentials.

1. As a repository administrator, open [Settings → Rulesets](https://github.com/elevate-for-humanity/Elevate-lms/settings/rules). If **Elevate verified release markers** already exists, verify its settings rather than creating a duplicate.
2. Select **New ruleset → New tag ruleset**. Name it **Elevate verified release markers** and set **Enforcement status** to **Active**.
3. Under **Target tags**, select **Add target → Include by pattern** and enter `efh-approved-release-claim-*`. The saved target must be `refs/tags/efh-approved-release-claim-*`. Leave exclusions and bypass entries empty.
4. Select only **Restrict updates** and **Restrict deletions**. Leave **Restrict creations** and **Block force pushes** off. The existing controller must still be able to create a new marker.
5. Select **Create**. If GitHub opens **Confirm access**, select **Use GitHub Mobile** and approve the matching request in the GitHub Mobile app. Complete the confirmation in GitHub; never share authentication codes or credentials.
6. Return to [Rulesets](https://github.com/elevate-for-humanity/Elevate-lms/rules) and verify the saved rule is active and matches steps 2–4. Confirm whether GitHub saved the rule before trying **Create** again. A confirmation prompt by itself does not mean the rule was saved.

## License

Proprietary. See [LICENSE](LICENSE) — © 2Exclusive LLC-S d/b/a Elevate for
Humanity Career and Training Institute. This repository is published for
transparency, security review, and platform documentation purposes.

## Contact

- Website: [elevateforhumanity.org](https://www.elevateforhumanity.org)
- Email: info@elevateforhumanity.org
- Apprenticeship sponsor (RAPIDS): 2025-IN-132301
