import { DURABLE_POSTS } from './durable-posts';

/**
 * Static blog posts — rendered at build time.
 * Add new posts here. They merge with any published DB posts at runtime.
 *
 * Public funding and outcome language must remain informational. A blog article
 * is not evidence of participant eligibility, program approval, an award,
 * credential issuance, employment, wages, or a completion timeline.
 */

export type BlogPost = {
  id: string;
  slug: string;
  title: string;
  excerpt: string;
  content: string;
  author_name: string;
  published_at: string;
  category: string;
  tags: string[];
  image: string;
  published: true;
};

const ELEVATE_POSTS: BlogPost[] = [
  {
    id: 'static-1',
    slug: 'what-is-wioa-and-how-does-it-pay-for-your-training',
    title: 'What Is WIOA — and How Can Training Funding Work?',
    excerpt:
      'WIOA can support eligible participants in eligible training programs. WorkOne or the responsible workforce agency determines eligibility, approved costs, and authorization.',
    published_at: '2025-05-01T00:00:00.000Z',
    author_name: 'Elizabeth Greene',
    category: 'Funding',
    tags: ['WIOA', 'Funding', 'Workforce Development'],
    image: '/images/licensed-envato/blog-funding-c6f603b0.webp',
    published: true,
    content: `## What Is WIOA?

The **Workforce Innovation and Opportunity Act (WIOA)** is a federal workforce-development law. In Indiana, local workforce professionals and the responsible workforce entities determine participant eligibility and authorize training services under the rules and funding available for the applicable program year.

WIOA assistance is not created by a training provider's website, application, eligibility quiz, or provider relationship. A participant must be found eligible and the training program and covered costs must be authorized by the responsible workforce agency.

## Who May Be Considered?

WIOA includes adult, dislocated-worker, and youth programs with different eligibility rules. Employment status, income, public-assistance status, layoff history, age, and other criteria can matter depending on the program. The responsible workforce agency makes the determination.

## What Costs May Be Authorized?

Depending on the participant, program, local policy, available funding, and written authorization, workforce assistance may include some combination of:

- approved training tuition or fees
- required books or materials
- approved credential or examination costs
- supportive services when separately authorized

Do not assume every cost is covered or that every Elevate program is eligible. Program-level status and participant authorization are separate controls.

## How to Start

1. Review the exact training program and its published tuition and requirements.
2. Contact your local WorkOne or responsible workforce office for an eligibility assessment.
3. Confirm that the specific program is eligible for the funding source being requested.
4. Obtain the required written authorization before treating an enrollment as workforce funded.
5. Complete Elevate's program-specific admissions and onboarding requirements.

Funding availability and approval timelines vary. Elevate does not issue WIOA eligibility determinations or guarantee an Individual Training Account.

[Review funding guidance](/funding/wioa) or [start the student application](/apply/student).`,
  },
  {
    id: 'static-2',
    slug: 'why-a-national-credential-matters-more-than-a-certificate-of-completion',
    title: 'Independent Credentials and Provider Certificates: What Is the Difference?',
    excerpt:
      'Learn the difference between a provider-issued certificate of completion and a credential issued by an independent certification, licensing, testing, or government authority.',
    published_at: '2025-05-08T00:00:00.000Z',
    author_name: 'Elizabeth Greene',
    category: 'Credentials',
    tags: ['Credentials', 'Certifications', 'Career', 'Workforce'],
    image: '/images/pages/success-hero.webp',
    published: true,
    content: `## Two Different Records

A **certificate of completion** is generally issued by a training provider to document completion of that provider's requirements.

An **independent credential, certification, license, registry status, or testing result** is controlled by the organization or government authority that owns that credential. Its eligibility rules, examinations, fees, renewal requirements, and issuance standards are not controlled by Elevate.

## Why the Distinction Matters

Applicants should know who controls the credential associated with a program before enrolling. A training provider can prepare a learner for an outside examination or licensing process without having authority to guarantee that the outside organization will issue the credential.

## Questions to Ask Before Enrolling

- Who is the credentialing, testing, registry, or licensing authority?
- Is an outside examination or application required?
- Are there age, education, background, clinical, work-hour, or other prerequisites?
- Are exam and application fees included in the published program price or separately funded?
- Does the training provider issue only a completion record, or does a third party issue the final credential?

Elevate publishes program-specific credential disclosures and separates provider completion records from third-party credential authority. Certification, licensing, registry placement, and examination outcomes are not guaranteed.

[Review programs](/programs) or [see consumer disclosures](/consumer-disclosures).`,
  },
  {
    id: 'static-3',
    slug: 'how-to-go-from-unemployed-to-employed-in-90-days-in-indiana',
    title: 'Planning a Career Transition in Indiana: A Practical Workforce Checklist',
    excerpt:
      'A practical sequence for reviewing workforce services, training options, funding authorization, credentials, and job-search support without promising a fixed employment timeline.',
    published_at: '2025-05-15T00:00:00.000Z',
    author_name: 'Elizabeth Greene',
    category: 'Career',
    tags: ['Career', 'Indiana', 'Workforce', 'WIOA', 'Job Training'],
    image: '/images/pages/how-it-works-hero.webp',
    published: true,
    content: `## Start With the Workforce System

If you are unemployed, underemployed, or changing careers in Indiana, begin by separating four questions: what occupation you are targeting, what training is required, whether a third party will authorize funding, and what the employer or licensing authority requires after training.

## Step 1: Assess the Occupation

Use current labor-market information and actual job postings to compare duties, schedule, location, licensing or credential requirements, and typical employer expectations. Wage information should be treated as market data, not a promise of individual earnings.

## Step 2: Review the Exact Program

Compare the published duration, tuition, delivery model, required in-person activity, credential objective, prerequisites, and enrollment requirements for the specific program. Program timelines can change and do not guarantee a completion date.

## Step 3: Determine Whether Funding Applies

If you want WIOA, Workforce Ready Grant, vocational-rehabilitation, employer, or another third-party funding source, confirm both the program's current status and your own eligibility with the responsible agency. Do not treat provider status, a website label, or a preliminary quiz as an award.

## Step 4: Complete Training and External Requirements

Training completion and third-party credential issuance are separate events when an outside certification, registry, testing, or licensing authority is involved. Complete all requirements that apply to the specific credential pathway.

## Step 5: Use Career Services Without Treating Them as a Placement Guarantee

Career services may include resume review, interview preparation, job-search support, referrals, and employer introductions. Hiring, placement, wages, start dates, and retention are controlled by employers and market conditions and are not guaranteed by Elevate.

## Build a Documented Plan

Keep copies of your program disclosures, enrollment agreement, funding authorization, credential requirements, and job-search records. A documented sequence is more useful than relying on broad promises about cost, speed, or employment outcomes.

[View all programs](/programs), [review funding guidance](/funding), or [apply as a student](/apply/student).`,
  },
  {
    id: 'static-host-shop-1',
    slug: 'how-indianapolis-barbershops-can-build-an-apprentice-talent-pipeline',
    title: 'How Indianapolis Barbershops Can Build an Apprentice Talent Pipeline',
    excerpt: 'A practical guide to becoming an apprenticeship Host Site, developing paid talent, documenting training, and exploring conditional workforce support.',
    published_at: '2026-09-05T00:00:00.000Z',
    author_name: 'Elizabeth Greene',
    category: 'Apprenticeships',
    tags: ['Indianapolis', 'Barbershops', 'Host Sites', 'Apprenticeships'],
    image: '/images/partners/kountry-kutz-interior.webp',
    published: true,
    content: `## Empty Chairs Are a Talent-Development Question

An empty chair does not have one universal dollar value, and an apprentice is not free labor. For an Indianapolis barbershop that wants to develop its team, a registered apprenticeship pathway can provide a structured way to employ and train a paid apprentice under qualified supervision.

## What the Host Site Does

The Host Site employs and pays the apprentice, provides a safe approved work environment, assigns qualified supervision, and verifies on-the-job learning hours and competencies. The shop remains responsible for payroll, insurance, equipment, supplies, scheduling, and normal employer obligations.

## What Elevate Supports

Elevate supports related instruction, onboarding, agreements, training records, hour and competency workflows, document review, and sponsor oversight. The secure Host Shop portal keeps operational records out of the public website.

## Where Workforce Reimbursement May Fit

Some employers and participants may qualify for WorkOne On-the-Job Training wage reimbursement. Eligibility, rate, covered hours, training plan, and timing are determined by the responsible workforce entity. Written authorization must be obtained before covered training begins.

## Start With the Worksite

Prepare the business license, supervising professional license, liability coverage, workers’ compensation certificate or valid exemption, EIN verification or W-9, and worksite details. Elevate reviews the occupation fit and current capacity before final approval or placement.

[Review the Indianapolis Host Site pathway](/partners/host-shops/indiana/indianapolis) or [submit the no-cost Host Site application](/partners/host-shop/apply).`,
  },
  {
    id: 'static-host-shop-2',
    slug: 'indiana-salon-owner-guide-to-workone-ojt-wage-reimbursement',
    title: 'Indiana Salon Owner’s Guide to WorkOne OJT Wage Reimbursement',
    excerpt: 'Understand what OJT wage reimbursement may cover, what remains the employer’s responsibility, and why written pre-authorization matters.',
    published_at: '2026-09-05T00:00:00.000Z',
    author_name: 'Elizabeth Greene',
    category: 'Workforce',
    tags: ['WorkOne', 'OJT', 'Indiana Salons', 'Wage Reimbursement'],
    image: '/images/licensed-envato/blog-employer-funding-ba2ff192.webp',
    published: true,
    content: `## Reimbursement Is Conditional—not Automatic

WorkOne On-the-Job Training support may reimburse an eligible employer for an authorized portion of eligible wages while an eligible participant learns job-specific skills. It is not automatic funding, free labor, a tuition award, or a payment promised by Elevate.

## The Decision Belongs to the Workforce Entity

The responsible WorkOne office or workforce entity evaluates the employer, participant, job, training plan, wage, reimbursement rate, covered period, and available funding. The employer should not begin work it expects to claim until written authorization is complete.

## Costs the Shop Still Carries

The Host Site remains the employer. It is responsible for wages, payroll taxes and records, insurance, supervision, tools, supplies, scheduling, workplace safety, and all other normal obligations except amounts specifically included in a written workforce agreement.

## Records Matter

Accurate payroll, attendance, on-the-job learning hours, competencies, supervisor approvals, and supporting documents make the process auditable. Elevate’s Host Shop portal centralizes those apprenticeship records; it does not replace the workforce entity’s funding decision.

## Plan Before You Promise

Use estimates only for planning. Do not advertise a reimbursement amount to a candidate, employee, or shop until the authorizing entity has confirmed it in writing.

[Explore regional Host Site support](/partners/host-shops) or [start the Host Site application](/partners/host-shop/apply).`,
  },
  {
    id: 'static-host-shop-3',
    slug: 'booth-renters-vs-paid-apprentices-what-indiana-salon-owners-should-compare',
    title: 'Booth Renters vs. Paid Apprentices: What Indiana Salon Owners Should Compare',
    excerpt: 'Compare two different business relationships without assuming either model guarantees revenue, retention, licensing, or funding.',
    published_at: '2026-09-05T00:00:00.000Z',
    author_name: 'Elizabeth Greene',
    category: 'Business',
    tags: ['Salon Business', 'Booth Rental', 'Apprenticeships', 'Indiana'],
    image: '/images/partners/generations-hair/color-transformation.webp',
    published: true,
    content: `## These Are Different Legal and Operating Models

A booth renter generally operates an independent business relationship, while a registered apprentice is a paid employee learning under an approved training structure. Classification, licensing, supervision, wage, tax, insurance, and recordkeeping rules must be evaluated for the actual arrangement.

## Compare Control and Responsibility

Salon owners should compare scheduling, service standards, client ownership, product use, supervision, education, payroll administration, workplace policies, and the degree of control the business exercises. A label in an agreement does not override the facts of the relationship.

## Compare Talent Development

An apprenticeship can help a shop deliberately develop a worker’s occupational skills through related instruction and documented on-the-job learning. That requires qualified supervision and consistent verification; it is not an instant staffing solution.

## Compare Economics With Real Numbers

Model wages, payroll costs, supervision time, supplies, chair utilization, service demand, pricing, retention, and any written reimbursement separately. Do not assume an apprentice will double foot traffic, fill every open chair, or create a particular amount of revenue.

## Choose the Model You Can Operate Correctly

The right structure depends on the shop’s capacity, business model, legal responsibilities, supervisor availability, and long-term workforce goals. Consult qualified legal, tax, licensing, and workforce professionals for decisions specific to your business.

[See approved Host Shop profiles](/partners/host-shops) or [check the Host Site requirements](/partners/host-shop/apply).`,
  },
  {
    id: 'static-invicta-1',
    slug: 'autonomous-ai-coding-studio-workforce-training-github-supabase',
    title: 'How We Built an Autonomous AI Coding Studio That Ships Directly to GitHub & Supabase',
    excerpt:
      'Inside Invicta: how Elevate for Humanity built a 4-agent AI coding crew (PARIS, ELLIE, LIZZY, ZORA) to run real workforce platforms and teach full-ownership software development.',
    published_at: '2026-12-26T00:00:00.000Z',
    author_name: 'Elizabeth Greene',
    category: 'Technology',
    tags: ['Invicta', 'AI Coding Studio', 'Workforce Training', 'GitHub', 'Supabase'],
    image: '/images/invicta/invicta-logo-full.jpg',
    published: true,
    content: `Elevate for Humanity is a workforce institute in Indianapolis. We run career training, Registered Apprenticeships, testing, and credential pathways, and all of it sits on top of a live web platform: program pages, student portals, stores, and the internal tools our staff use every day. That platform has to be built, repaired, and improved constantly, and like every training organization we know, we could not hire a full software team to do it.

So we built one. Invicta is the autonomous coding studio we created to do that work, and it is now available to other builders, schools, and workforce programs. This article explains why Invicta works the way it does — a crew of four specialized AI agents, shipping real code directly into accounts the customer owns — and what running it in production has taught us.

## The Problem With Sandboxed AI Builders

The current generation of AI app builders is genuinely impressive at one thing: the first demo. Describe an app, and a few minutes later something that looks like the app appears on screen. For a prototype or a pitch, that is valuable, and we do not dismiss it.

The problems start where the demo ends. In a sandboxed builder, your project lives inside the vendor's environment. The code sits in their repository or in no repository you control. The database is provisioned under their account, under their rules. When something breaks in production — a payment flow, a login, a migration that never ran — you are not debugging your system; you are describing your system to a chat window and hoping it guesses correctly. And when you outgrow the tool, leaving means extracting whatever export the vendor chooses to offer and rebuilding the rest by hand.

There is a deeper issue for anyone who teaches software for a living. A sandbox hides exactly the parts of the craft that employers pay for: a real repository with a real commit history, a real database with real migrations, a real deployment pipeline, and the discipline of finishing unglamorous work — the repair that sat in a queue, the page that was never built, the integration that half-works. A student who learns inside a closed builder learns the builder. A student who learns inside GitHub and Supabase learns the profession.

There is also the question of what happens on day ninety. Most software work is not creation; it is maintenance — small repairs, content changes, a dependency that needs attention, a form that stopped sending. Sandboxed tools are priced and designed for the excitement of day one, and the cost of every change inside them is opaque: credits burn inside a black box, and the owner cannot see what a change cost or why. A business that cannot see what its own website costs to maintain does not really own its website, whatever the marketing page says.

Generation was never the hard part of software. Finishing, deploying, maintaining, and owning are the hard parts. We built Invicta to be judged on those.

## Inside the 4-Agent Crew (PARIS, ELLIE, LIZZY, ZORA)

A single AI agent asked to do everything — plan, write code, check its own work, talk to the customer, and declare victory — will eventually do all of it badly. Real software teams split the work because different work needs different accountability. Invicta is organized the same way, as a crew of four named specialists.

PARIS leads the engineering lane. PARIS takes the job, plans it, writes and repairs the code, runs the migrations, and ships the result. When you hand Invicta a broken checkout page or a missing feature, PARIS is the agent doing the work in your repository.

ELLIE works the support lane — the human-facing side of a job: what was asked, what is happening, and what the customer needs to know, in plain language rather than engineering jargon.

LIZZY works the admin and media lane: the content, pages, and operational material that surround the code, so a job that needs a page written as well as built does not stall waiting for a human to fill in the blanks.

ZORA works the quality and compliance lane. ZORA checks the work before anyone calls it done, because the most expensive sentence in software is "it should be fixed now" said about something nobody verified.

A job moves through the crew the way work moves through a real team. The request is taken in and understood, the work is planned, the build happens in the customer's own repository, the result is checked, and the outcome is reported back in plain words. Each lane sees the same job record, so the support answer ELLIE gives you, the page LIZZY produced, the code PARIS committed, and the checks ZORA ran are all describing the same piece of work — not four separate conversations that have to be reconciled by the customer.

Two operating rules hold the crew together. First, a job completes, or it comes back with a named, honest reason. Queued and spinning forever is treated as a defect, not a status. Second, every job is recorded in a run ledger the customer can inspect: what ran, what it produced, and what it cost. The crew's work is not a black box that asks for trust; it is a record that can be checked.

## Zero Lock-In Architecture (GitHub + Supabase)

Invicta's architecture follows from one decision: the customer brings their own accounts. When you start, you connect your own GitHub and your own Supabase. Each customer gets their own repository and their own Supabase project, provisioned for them and isolated to them. The crew then works the way a hired engineering team would — it reads the project you already have, commits code to your repository, runs migrations against your database, and deploys the result.

Getting started is deliberately undramatic. You sign up, connect the two accounts you already use, and the workspace is provisioned inside them. Then you describe a job the way you would describe it to a contractor: the website you need, the app you have in mind, the store that needs building, the repair that has been waiting. The crew plans it, builds it, and ships a deployed result — and because every customer's workspace lives in that customer's own accounts, one customer's project is never mixed into another's. Isolation is not a policy promise; it is a consequence of where the work physically lives.

Because the work lands in your accounts from the first commit, there is nothing to export at the end of a job and nothing held hostage if you cancel. Your code, your data, and your commit history go with you, because they were never anywhere else. Your Git history doubles as an audit trail: every change the crew makes is a commit you can read, diff, and revert.

The metering follows the same transparency rule. Work in the studio is charged in credits, and a standard job costs 2 credits. Every grant, purchase, and spend is written to your credit ledger, and your balance is the ledger — there is no separate counter that can drift from the record. When credits run out, work pauses; nothing runs on empty and nothing bills you by surprise.

This is deliberately boring infrastructure. GitHub and Supabase are the tools working developers already use, which is the point: skills and projects built on Invicta transfer directly to the wider industry, and no customer has to bet their business on a proprietary runtime surviving.

## Case Study — Running Elevate for Humanity in Production

Invicta's first and most demanding customer is Elevate for Humanity itself. The same crew that customers hire maintains Elevate's own training platform, stores, and program sites — the live systems that our students, instructors, employer partners, and staff depend on daily.

That platform is not a brochure site. It carries program pages across healthcare, skilled trades, beauty apprenticeships, and business training; enrollment and student-facing flows; testing and credential information; and the storefronts of the businesses under the Elevate umbrella. It changes constantly, because programs open, schedules move, and partners need new pages — and every change is a job the crew has to finish in the same production environment our applicants and students are using at that moment.

That arrangement disciplines the product in a way no beta program can. When the crew builds a program page, real applicants use it. When it repairs a store flow, real orders move through it. When it fails, it fails in front of the organization that built it, and the failure becomes a fix in the product rather than a ticket that disappears into a vendor's queue. The rule we hold every job to — done, or honestly explained — was not written for marketing. It was written because a workforce institute cannot tell a student "your portal should work now" on the strength of an agent's confidence.

Running our own platform on Invicta also closed the loop between the software business and the training business. The workflows Invicta performs for Elevate — building pages, repairing flows, maintaining stores and program sites — are the same workflows our technology students are learning to direct and supervise. The tool our students train on is the tool that runs the school.

## How Schools & Workforce Programs Can License Invicta

Invicta is available to individuals, and it is built to be licensed by schools, bootcamps, career centers, and workforce programs that want students working in real repositories instead of training sandboxes.

The plans are simple. Personal is $20 per month with 60 credits for solo builders and small projects. Pro is $60 per month with 250 credits for active products and growing teams. Invicta Business is $120 per month with 700 credits pooled across your seats, so instructors and student cohorts draw from one shared balance instead of juggling individual accounts. On any plan, a standard job costs 2 credits, and the shared ledger gives program administrators an inspectable record of what was run and what it cost — the kind of documentation workforce funding expects.

For a training program, the educational argument matters as much as the price. Learners direct real jobs, read real commits, and watch a professional workflow — plan, build, verify, ship — happen inside accounts the institution controls. When the cohort ends, the work remains in your repositories, owned by you.

Rolling it out is straightforward. An instructor holds the Business plan, the cohort draws from the pooled balance, and students begin with small, real jobs — a page for a local business, a repair on a practice project, a storefront for a class venture — each one reviewed in class through the same ledger and commit history the crew worked from. Students leave with something no sandbox can give them: a public record of real work, in real tools, that an employer can open and read.

You can start the same way our own team did: with a small, real job. The free trial runs 14 days and includes 20 build credits and 5 Browser work credits, with no card required to look around.

[See Invicta's plans and start the free trial](/apps/invicta).`,
  },
];

export const STATIC_POSTS: BlogPost[] = [...ELEVATE_POSTS, ...DURABLE_POSTS];
