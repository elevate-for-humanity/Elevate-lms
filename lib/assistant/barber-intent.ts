/**
 * Barber program assistant — INTENT FIRST (owner directive, Dec 24, 2026,
 * register Section 14).
 *
 * The old assistant matched raw keyword substrings in dictionary order, so a
 * barbershop owner asking "is it free for my shop to become a host site?" hit
 * the `free|funding` key and received the STUDENT financial-aid answer
 * verbatim — the live misroute machine behind register rows #96–#99.
 *
 * This module classifies the asker's intent BEFORE any FAQ answer is chosen,
 * and partitions the answers by intent:
 * - A host shop gets the SHOP's money view (program cost, the student's
 *   weekly amounts, and what the shop itself pays apprentices). Funding
 *   information is never blocked from a shop — it is shaped for the shop.
 * - What a business must never receive is the student financial-aid
 *   APPLICATION loop (its own deposit demand / WIOA eligibility path).
 * - A confirmed student gets the student answers.
 * - An unknown intent gets the one intent question — never a guessed answer.
 */

export type BarberIntent = 'student' | 'host_shop' | 'employer' | 'unknown';

const HOST_SIGNALS = [
  'my shop',
  'my barbershop',
  'my barber shop',
  'my salon',
  'our shop',
  'our barbershop',
  'our salon',
  'become a host',
  'becoming a host',
  'host site',
  'host apprentices',
  'hosting apprentices',
  'sign my shop',
  'sign my barbershop',
  'sign my salon',
  'register my shop',
  'shop owner',
  'barbershop owner',
  'salon owner',
  'as an owner',
  'i own a shop',
  'i own a barbershop',
  'i own a salon',
  'we take apprentices',
  'take on an apprentice',
  'take apprentices at',
  'my chairs',
];

const EMPLOYER_SIGNALS = [
  'we are hiring',
  "we're hiring",
  'hire barbers',
  'hiring barbers',
  'as an employer',
  'our company hires',
  'staffing for my',
];

const STUDENT_SIGNALS = [
  'become a barber',
  'becoming a barber',
  'i want to enroll',
  'how do i enroll',
  'sign up for the program',
  'sign me up',
  'my tuition',
  'get my license',
  'get licensed',
  'i need training',
  'start training',
  'my deposit',
  'i am a student',
  "i'm a student",
  'prospective student',
  'future student',
];

/** Explicit short picks a person can answer the intent question with. */
const INTENT_PICKS: Record<string, BarberIntent> = {
  student: 'student',
  'a student': 'student',
  'future student': 'student',
  'shop owner': 'host_shop',
  'a shop owner': 'host_shop',
  'host shop': 'host_shop',
  'host site': 'host_shop',
  host: 'host_shop',
  employer: 'employer',
  'an employer': 'employer',
};

export function classifyBarberIntent(raw: string): BarberIntent {
  const q = ` ${String(raw || '').toLowerCase().trim()} `;
  const pick = INTENT_PICKS[q.trim()];
  if (pick) return pick;
  const text = q;
  if (HOST_SIGNALS.some((s) => text.includes(s))) return 'host_shop';
  if (EMPLOYER_SIGNALS.some((s) => text.includes(s))) return 'employer';
  if (STUDENT_SIGNALS.some((s) => text.includes(s))) return 'student';
  return 'unknown';
}

export const BARBER_INTENT_QUESTION = `Quick question so I give you the right information: are you asking as **a future student** in the Barber Apprenticeship, or as **a shop owner** interested in hosting apprentices at your shop?`;

export const HOST_MONEY_ANSWER = `Here's the money picture **from your shop's side**:

• **Your shop is never charged tuition or a deposit.** Hosting costs the shop no program fees.
• **The student's program cost is $4,980 total** — the student pays it: a $600 deposit at enrollment, then weekly payments on the remaining balance.
• **What your shop pays is the apprentice's wages.** Apprentices are W-2 employees of your shop, on the registered wage progression: **$8.00/hour to start, stepping to $9.00/hour, then $9.50/hour** as the apprentice advances through the program.

Ready to host apprentices? Apply here: /partners/host-shop/apply`;

const HOST_FAQ: Record<string, string> = {
  'cost|price|tuition|fee|free|funding|financial aid|deposit|charge': HOST_MONEY_ANSWER,

  'pay|earn|wage|salary': `As a host shop, your apprentices are **W-2 employees of your shop**. The registered apprentice wage progression is:

• **$8.00/hour** starting
• **$9.00/hour** as the apprentice advances
• **$9.50/hour** at the top step

The student's tuition ($4,980) is the student's own payment plan with Elevate — your shop is never charged a deposit or tuition. Details and the host application: /partners/host-shop/apply`,

  'sign up|signup|register|join|become a host|host site|host shop|apply|get started|start hosting': `**Becoming a host shop** is a business application — separate from the student application:

1. Apply at /partners/host-shop/apply (business information, license, chairs/stations)
2. We review your shop and confirm it as a training site
3. Apprentices are placed with you for their on-the-job hours
4. You train and supervise them in your shop, and approve their hours

Your shop pays no tuition and no deposit. The apprentice's wages follow the registered progression ($8.00 → $9.00 → $9.50/hour).`,

  'requirements|qualify|eligible|need': `**Host shop requirements:**

• A licensed barbershop/salon operating in Indiana
• A licensed barber on site to supervise apprentices
• A chair/station where the apprentice can train and serve clients
• Willingness to track and approve the apprentice's on-the-job hours

Apply at /partners/host-shop/apply — the application asks business questions only, never student financial-aid questions.`,

  'hours': `Apprentices complete **2,000 hours** total: on-the-job training at your shop plus related instruction through Elevate. As the host, you schedule the apprentice's shop hours with them and approve their time. Wage progression while they train: $8.00 → $9.00 → $9.50/hour.`,
};

export const HOST_DEFAULT_ANSWER = `I can help with hosting apprentices at your shop — what it costs (your shop is never charged tuition or a deposit), what you pay apprentices ($8.00 → $9.00 → $9.50/hour progression), the requirements, and how to apply: /partners/host-shop/apply

What would you like to know?`;

const STUDENT_FAQ: Record<string, string> = {
  'hours': `The Barber Apprenticeship requires **2,000 hours** of training:
• On-the-job training (OJT) at a licensed barbershop
• Related instruction (Prestige Elevation Barber Curriculum on Elevate LMS)

At 40 hours/week, this takes about 50 weeks (12-15 months).
At 30 hours/week, it takes about 67 weeks (15-18 months).`,

  'cost|price|tuition|fee': `**Program Cost: $4,980**

• Deposit: $600 - due at enrollment
• Remaining Balance: $4,380 - paid weekly

Weekly payment examples:
• 40 hrs/week: ~$87.60/week for 50 weeks
• 30 hrs/week: ~$65.37/week for 67 weeks

Payment plans are available. Contact us with any questions about payment.`,

  'wioa|wrg|funding|free|financial aid': `This is a **fee-based program** ($4,980 total).

**Payment Options:**
• Pay in full: $4,980 (card or bank transfer)
• Affirm/Klarna/Afterpay: Split into payments (terms set by lender)
• Deposit + weekly: $600 deposit, then weekly payments until complete

Payment is collected after your enrollment is approved.

Ready to get started? Apply at /apply/student`,

  'requirements|qualify|eligible': `**Basic Requirements:**
• 18+ years old
• High school diploma or GED
• Valid government ID
• Pass background check
• Professional attitude

**No prior experience needed!** We train you from the basics.

You'll also need a host barbershop for your OJT hours. We can help match you with a partner shop.`,

  'license|state board|certification': `After completing 2,000 hours, you'll be eligible to take the **Indiana State Board Barber Exam**.

Upon passing, you receive your **Indiana Barber License**, allowing you to work as a licensed barber anywhere in Indiana.

We provide state board prep as part of the program.`,

  'shop|barbershop|where|location': `Training takes place at **licensed partner barbershops** in the Indianapolis area.

We'll help match you with a shop based on:
• Your location
• Your schedule
• Shop availability

Already have a shop in mind? They can apply to become a partner training site at /partners/host-shop/apply.`,

  'start|begin|enroll|apply': `**Ready to start?** Here's how:

1. Apply at /apply/student
2. Speak with an enrollment advisor
3. Complete enrollment paperwork
4. Choose your payment plan
5. Get matched with a partner shop
6. Start training!

Payment is collected after your enrollment is approved.`,

  'schedule|hours per week|part time|full time': `You choose your schedule with your host shop:

• **Full-time (40 hrs/week)**: ~12-15 months to complete
• **Part-time (25-30 hrs/week)**: ~18-24 months to complete

Most apprentices work during regular shop hours. Your weekly payment amount is based on your schedule.`,

  'pay|earn|wage|salary': `Yes, you **earn while you learn**!

As a registered apprentice, you are a W-2 employee of your host shop. Your compensation is set by your employer and must meet or exceed applicable minimum wage laws — the platform does not set or suggest pay rates.

After licensure, barbers typically earn $35,000–$65,000+/year depending on location, clientele, and whether you rent a chair or own a shop.`,
};

const EMPLOYER_ANSWER = `For hiring and employer partnerships, the employer application is the right door: /apply/employer — it asks business questions only. If you're a shop owner looking to train apprentices at your own shop, that's the host shop application instead: /partners/host-shop/apply`;

function matchFaq(bank: Record<string, string>, question: string): string | null {
  const q = question.toLowerCase();
  for (const [keywords, answer] of Object.entries(bank)) {
    if (keywords.split('|').some((kw) => q.includes(kw))) return answer;
  }
  return null;
}

/**
 * Answer a question under a CONFIRMED intent. Returns null when the intent's
 * own bank has no answer (the caller may fall back to the AI assistant WITH
 * the intent attached — never to another intent's bank).
 */
export function answerBarberQuestion(intent: BarberIntent, question: string): string | null {
  if (intent === 'host_shop') return matchFaq(HOST_FAQ, question) ?? HOST_DEFAULT_ANSWER;
  if (intent === 'employer') return EMPLOYER_ANSWER;
  if (intent === 'student') return matchFaq(STUDENT_FAQ, question);
  return null;
}
