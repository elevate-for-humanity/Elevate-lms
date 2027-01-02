import type { TenantSitePage, TenantSiteSection } from './site-types';

/**
 * The Legacy Journal — full articles (pilot parity, owner ruling Dec 30,
 * 2026). The pilot site (legacy83-35-223-124-98.sslip.io) carries nine full
 * articles under /legacy-journal/<slug>; the published tenant config only
 * ever carried four short journal-feed perspectives and no article pages.
 * The article texts below are the pilot's own words, pulled verbatim from
 * the pilot's rendered article pages on Dec 30, 2026 — never rewritten,
 * never supplemented. The pilot's closing contact strip is its page footer
 * and is not part of the article body; the tenant site footer covers it.
 *
 * Dates: two articles carry a byline date on the pilot (November 20, 2025
 * and November 15, 2025). Icy Williams asked on Dec 24, 2026 that journal
 * post dates move to months in 2026, so those two keep their recorded
 * month and day with the year moved to 2026. The other seven articles and
 * the four journal-feed perspectives carry no date on the pilot or in any
 * content record; they are dated from the Legacy 83 publication record
 * (website_publications.published_at = 2026-12-01), i.e. December 2026.
 */

export type Legacy83JournalBlock =
  | { kind: 'text'; heading?: string; text: string }
  | { kind: 'cta'; heading: string; text: string; buttonText: string; buttonHref: string };

export interface Legacy83JournalArticle {
  slug: string;
  title: string;
  category: string;
  /** ISO yyyy-mm-dd, shown on journal cards as "Month YYYY". */
  date: string;
  /** Date as shown in the article page eyebrow. */
  dateLabel: string;
  /** The article's opening paragraph — hero text and index-card excerpt. */
  excerpt: string;
  image: string;
  imageAlt: string;
  blocks: Legacy83JournalBlock[];
}

const ASSESSMENT_TEXT = 'Take the five-question Growth IQ self-assessment for an indicative overall readiness score. For tailored guidance or an action plan, arrange a separate consultation with Legacy 83.';
const DISCUSS_TEXT = 'Discuss your business priorities with Legacy 83, including leadership, documented systems, and succession readiness. A consultation can help you decide which next steps fit your situation.';

const assessment = (heading: string): Legacy83JournalBlock =>
  ({ kind: 'cta', heading, text: ASSESSMENT_TEXT, buttonText: 'Take the Assessment', buttonHref: '/growth-iq' });
const discuss = (heading: string): Legacy83JournalBlock =>
  ({ kind: 'text', heading, text: DISCUSS_TEXT });

const PUBLICATION_DATE = '2026-12-01';
const PUBLICATION_LABEL = 'December 2026';

export const LEGACY83_JOURNAL_FEED_DATE = PUBLICATION_DATE;

export const LEGACY83_FULL_ARTICLES: Legacy83JournalArticle[] = [
  {
    slug: '5-signs-business-would-collapse-without-you',
    title: '5 Signs Your Business Would Collapse Without You',
    category: 'Succession & Legacy',
    date: PUBLICATION_DATE,
    dateLabel: PUBLICATION_LABEL,
    excerpt: "If you can't take a two-week vacation without your phone blowing up, you don't have a business—you have a job. And worse, it's a job that owns you instead of the other way around.",
    image: '/images/legacy83/review-continuity.webp',
    imageAlt: 'Seedling representing continuity and long-term growth',
    blocks: [
      { kind: 'text', text: "Every business owner dreams of building something that lasts. But here's the harsh reality: most businesses are held together by the sheer willpower of their founder. Remove that founder, and the whole thing crumbles like a house of cards.\n\nThe good news? You can change this. But first, you need to recognize the warning signs. Take our quick assessment to see where your business stands." },
      assessment('Is Your Business Built to Last?'),
      { kind: 'text', heading: "1. You're the Only One Who Can Make Decisions", text: "Does everything—from approving a $50 expense to hiring a new team member—require your sign-off? If your team can't move forward without asking \"What do you think?\" you're not just running a business; you're babysitting adults.\n\nThis isn't just inefficient—it's dangerous. What happens if you get sick? What if you want to sell the business someday? A potential buyer will see this as a massive risk, and your valuation will plummet.\n\n\"The businesses that command the highest multiples are the ones where the owner could walk away tomorrow and everything would keep running smoothly.\"" },
      { kind: 'text', heading: "2. Your Team Can't Solve Problems Without You", text: "When something goes wrong—and something always goes wrong—does your team come to you with solutions, or just problems? If you're the only one who knows how to fix things, you've built yourself a very expensive, very stressful job.\n\nGreat leaders don't solve every problem. They build teams that can solve problems. They create systems and processes that anticipate issues before they become crises." },
      { kind: 'text', heading: '3. Your Customers Only Want to Talk to You', text: "This is a classic trap. You think you're being \"customer-focused\" by handling every client relationship personally. But what you're really doing is creating a business that can't scale—and can't be sold.\n\nThe most valuable businesses have strong customer relationships that extend beyond the founder. Your clients should love your brand, not just you." },
      { kind: 'text', heading: "4. You Can't Take a Real Vacation", text: "When was the last time you took a two-week vacation where you didn't check email, didn't take calls, and didn't worry about what was happening back at the office? If you can't remember, your business owns you.\n\nHere's a challenge: Book a two-week trip somewhere with no internet. If the thought terrifies you, you know exactly what you need to work on." },
      { kind: 'text', heading: '5. You Have No Idea What Your Business Is Worth', text: "If someone offered to buy your business today, would you know what it's actually worth? Most owners don't. And the ones who are overly dependent on the founder are almost always disappointed by the valuation.\n\nA business that depends on its owner is worth less than one that doesn't. It's that simple. Buyers pay premiums for businesses that run themselves. They discount—or walk away from—businesses that can't survive without the founder." },
      { kind: 'text', heading: 'The Solution: Build a Business That Outlives You', text: "Here's the truth: You didn't start your business to create a prison for yourself. You started it to create freedom, wealth, and something meaningful that lasts.\n\nThe path forward requires three things:\n\nSystems: Document everything. Create processes that anyone can follow.\n\nTeam: Hire people who are smarter than you. Build a leadership team you can trust.\n\nVision: Create a purpose that extends beyond you. Build a brand, not just a business." },
      discuss('Ready to Build a Business That Thrives Without You?'),
      { kind: 'text', heading: 'The Bottom Line', text: "Your business should serve you, not the other way around. If you're seeing any of these five signs, it's time to make a change. The longer you wait, the harder it becomes—and the more value you're leaving on the table.\n\nDon't let another year go by building a job instead of a legacy. Take the first step today." },
    ],
  },
  {
    slug: 'succession-planning-checklist',
    title: 'The Succession Planning Checklist Every Owner Needs',
    category: 'Succession & Legacy',
    date: PUBLICATION_DATE,
    dateLabel: PUBLICATION_LABEL,
    excerpt: "Whether you're 5 years or 15 years from exit, having a succession plan isn't optional—it's essential. Here's your complete checklist to ensure your business legacy is protected.",
    image: '/images/legacy83/review-continuity.webp',
    imageAlt: 'Seedling representing continuity and long-term growth',
    blocks: [
      { kind: 'text', text: "Every business owner will exit their business eventually. The only question is whether you'll do it on your terms—or someone else's. Without a proper succession plan, you're not just risking your retirement; you're risking everything you've built." },
      assessment('How Ready Is Your Business for Transition?'),
      { kind: 'text', heading: 'The 12-Point Succession Planning Checklist', text: '' },
      { kind: 'text', heading: '1. Define Your Exit Timeline', text: "Set a target date for your exit. Whether it's 3 years or 10, having a deadline forces action and helps you work backward to create your plan." },
      { kind: 'text', heading: '2. Identify Potential Successors', text: 'Will it be family? Key employees? An outside buyer? Each option requires a different preparation strategy. Start identifying and grooming successors now.' },
      { kind: 'text', heading: '3. Get a Professional Valuation', text: "You can't optimize what you don't measure. A professional valuation gives you a baseline and identifies value drivers you can improve before exit." },
      { kind: 'text', heading: '4. Document All Processes', text: 'Create standard operating procedures for every critical function. A business that runs on systems is worth more than one that runs on tribal knowledge.' },
      { kind: 'text', heading: '5. Build Your Leadership Team', text: 'Develop a management team that can run the business without you. Buyers pay premiums for businesses with strong leadership in place.' },
      { kind: 'text', heading: '6. Clean Up Your Financials', text: 'Ensure 3-5 years of clean, audited financial statements. Eliminate personal expenses run through the business. Buyers scrutinize financials heavily.' },
      { kind: 'text', heading: '7. Diversify Your Customer Base', text: 'No single customer should represent more than 10-15% of revenue. Concentration risk is a major red flag for buyers and significantly reduces valuation.' },
      { kind: 'text', heading: '8. Protect Intellectual Property', text: 'Ensure all IP is properly registered and owned by the business, not individuals. This includes patents, trademarks, copyrights, and proprietary processes.' },
      { kind: 'text', heading: '9. Establish Key Employee Retention', text: 'Create golden handcuffs for critical team members. Employment agreements, non-competes, and retention bonuses protect your business value during transition.' },
      { kind: 'text', heading: '10. Consult Your Advisory Team', text: 'Assemble and meet with your accountant, attorney, financial planner, and business broker. Each plays a critical role in a successful exit.' },
      { kind: 'text', heading: '11. Plan Your Life After Exit', text: 'What will you do with your time? Many owners struggle with identity loss after selling. Having a plan for your next chapter ensures a fulfilling transition.' },
      { kind: 'text', heading: '12. Create Your Legacy Vision', text: "What do you want your business to become after you're gone? Document your values, vision, and hopes for the company's future to guide successors." },
      { kind: 'text', heading: 'The Cost of Waiting', text: "Here's what most business owners don't realize: every year you delay succession planning, you're potentially losing hundreds of thousands—or even millions—in business value. Why? Because the factors that drive valuation take time to implement.\n\nYou can't build a leadership team overnight. You can't diversify your customer base in a month. You can't create bulletproof systems in a weekend. These things take years.\n\nThe Hard Truth\n\nThe best time to start succession planning was 5 years ago. The second best time is today." },
      { kind: 'text', heading: 'Your Next Steps', text: "Don't let this be another article you read and forget. Take action today. The future of your legacy depends on the decisions you make right now." },
      discuss('Ready to Secure Your Business Legacy?'),
    ],
  },
  {
    slug: 'build-leadership-team-you-can-trust',
    title: 'How to Build a Leadership Team You Can Trust',
    category: 'Leadership & Workforce',
    date: PUBLICATION_DATE,
    dateLabel: PUBLICATION_LABEL,
    excerpt: "The difference between a business that scales and one that stalls often comes down to one thing: the leadership team. Here's how to build yours and finally break through the ceiling that's been holding you back.",
    image: '/images/legacy83/review-events.webp',
    imageAlt: 'Illustrative business leadership conversation',
    blocks: [
      { kind: 'text', text: "You've probably heard the saying: \"The bottleneck is always at the top of the bottle.\" For most business owners, that bottleneck is you. Not because you're incompetent—quite the opposite. You're too capable, too involved, and too essential.\n\nThe businesses that scale to 8, 9, or 10 figures have something in common: they have leadership teams that function without the founder's constant involvement. And the owners of those businesses? They have something priceless: peace of mind." },
      assessment('Is Your Leadership Team Ready for Growth?'),
      { kind: 'text', heading: "The Problem: Why Most Owners Can't Let Go", text: "Before we talk about how to build your leadership team, let's address the elephant in the room: trust. Most owners can't build a strong team because they can't trust anyone to do the job as well as they can.\n\nAnd you know what? They're usually right—at first. No one will care about your business as much as you do. No one will have your institutional knowledge. No one will make decisions exactly like you would.\n\n\"The goal isn't to find people exactly like you. The goal is to find people who are better than you at specific things, and then get out of their way.\"" },
      { kind: 'text', heading: 'The 5 Pillars of a Trusted Leadership Team', text: '' },
      { kind: 'text', heading: '1. Hire for Values Alignment', text: "Skills can be taught. Values can't. Before you hire for competence, hire for character. Ask yourself: Would I trust this person with my reputation? Would they make decisions aligned with what matters most to me?\n\nAction Step: Define your top 5 non-negotiable values. Use behavioral interview questions to assess alignment before making any leadership hire." },
      { kind: 'text', heading: '2. Create Crystal-Clear Roles and Authority', text: "Nothing kills trust faster than ambiguity. Your leadership team needs to know exactly what they're responsible for and what decisions they can make without your approval.\n\nAction Step: Document decision-making authority matrices. What can they decide independently? What requires consultation? What needs your approval? Be specific." },
      { kind: 'text', heading: '3. Invest in Their Development', text: "Trust grows when you invest in people. Provide coaching, training, and opportunities for growth. When you demonstrate that you believe in their potential, they'll rise to meet your expectations.\n\nAction Step: Allocate 5-10% of your leadership payroll budget to professional development. Create individual growth plans for each team member." },
      { kind: 'text', heading: '4. Practice Radical Transparency', text: "Trust is a two-way street. Share your vision, your concerns, and even your mistakes with your leadership team. When they understand the full picture, they can make better decisions and feel true ownership.\n\nAction Step: Implement weekly leadership team meetings where you share financials, challenges, and strategic thinking openly." },
      { kind: 'text', heading: '5. Let Them Fail (Within Boundaries)', text: "Trust isn't proven until it's tested. Give your team real responsibility and let them make mistakes. The key is creating a culture where failures are learning opportunities, not career-ending disasters.\n\nAction Step: Identify 3 decisions you've been making that someone else should own. Delegate them this month and commit to not intervening unless absolutely necessary." },
      { kind: 'text', heading: 'The Transition: From Doer to Leader', text: "Building a trusted leadership team requires you to change how you operate. You need to shift from being the best doer in the company to being the best leader of leaders. This is uncomfortable. It requires letting go of control and embracing a new identity.\n\nBut here's what awaits you on the other side: a business that grows without your constant presence. A team that solves problems without escalating everything to you. And most importantly, the freedom to focus on what only you can do—vision, strategy, and building relationships.\n\nThe Reward\n\nBusiness owners with strong leadership teams work fewer hours, earn more, and have businesses worth significantly more at exit." },
      discuss('Ready to Build Your Leadership Team?'),
      { kind: 'text', heading: 'The Bottom Line', text: "Your business will never scale beyond your personal capacity unless you build a leadership team you trust. The good news? Trust can be built systematically. It requires intention, investment, and a willingness to let go—but the rewards are transformational.\n\nDon't wait until you're burned out or until a crisis forces your hand. Start building your leadership team today." },
    ],
  },
  {
    slug: 'exit-strategy-sell-transition-close',
    title: 'Exit Strategy: Sell, Transition, or Close?',
    category: 'Succession & Legacy',
    date: PUBLICATION_DATE,
    dateLabel: PUBLICATION_LABEL,
    excerpt: "Every business owner will exit their business eventually. The question is whether you'll do it on your terms—or someone else's. Let's explore your options and discover the path that maximizes both your wealth and your legacy.",
    image: '/images/legacy83/review-continuity.webp',
    imageAlt: 'Seedling representing continuity and long-term growth',
    blocks: [
      { kind: 'text', text: "You've spent years—maybe decades—building your business. You've sacrificed weekends, missed family events, and poured your heart and soul into creating something meaningful. Now it's time to think about what comes next.\n\nBut here's the uncomfortable truth: most business owners don't have an exit plan. They haven't thought through their options, haven't prepared their business for transition, and haven't positioned themselves to maximize value. When the time comes—whether by choice or circumstance—they're forced into reactive mode, often leaving millions on the table." },
      assessment("What's Your Best Exit Path?"),
      { kind: 'text', heading: 'Your Three Exit Options', text: "When it comes to exiting your business, you essentially have three paths. Each has pros and cons, and the right choice depends on your goals, timeline, and what you've built.\n\nSelling to an outside buyer—whether a strategic acquirer, private equity firm, or competitor—can provide the highest financial return. Strategic buyers often pay premiums for synergies, while financial buyers look for strong cash flows and growth potential.\n\nPros:\nHighest potential valuation and liquidity\nClean break with no ongoing obligations\nAccess to resources for business growth\n\nCons:\nRequires extensive preparation (2-5 years ideally)\nLoss of control over company culture and legacy\nPotential staff changes and restructuring\n\nBest for: Owners seeking maximum financial return and a clean exit, particularly those with businesses generating $1M+ in annual profit.\n\nPassing the torch to family members or key employees preserves your legacy and maintains continuity. This path requires careful grooming of successors and often takes longer than a third-party sale, but can be deeply fulfilling.\n\nPros:\nPreserves company culture and values\nMaintains legacy and community relationships\nPotential tax advantages and gradual transition\n\nCons:\nLower valuation than third-party sale\nFamily dynamics can complicate decisions\nRequires 5-10+ years of succession planning\n\nBest for: Owners who prioritize legacy preservation and have capable, committed successors already in place.\n\nWhile not ideal, closing or liquidating is sometimes the right choice—particularly for businesses with significant challenges, declining markets, or owners who need to exit quickly due to health or personal circumstances.\n\nWhen it makes sense:\nBusiness has minimal transferable value\nMarket conditions make sale unlikely\nOwner health or personal emergency requires immediate exit\n\nBest for: Businesses with limited market value or owners facing circumstances that prevent other exit options." },
      { kind: 'text', heading: 'How to Prepare for Your Exit (Regardless of Which Path You Choose)', text: "No matter which exit strategy you pursue, preparation is the key to maximizing value and ensuring a smooth transition. Here's what every owner should do, starting now:" },
      { kind: 'text', heading: '1. Get a Professional Valuation', text: "You can't optimize what you don't measure. Understand your current value and the drivers that could increase it." },
      { kind: 'text', heading: '2. Reduce Owner Dependency', text: "The more the business depends on you, the less it's worth. Build systems and teams that can operate without you." },
      { kind: 'text', heading: '3. Clean Up Your Financials', text: 'Ensure 3-5 years of clean, auditable financial statements. Eliminate personal expenses and questionable transactions.' },
      { kind: 'text', heading: '4. Diversify Revenue Sources', text: 'No customer should represent more than 10-15% of revenue. Concentration risk destroys valuation.' },
      { kind: 'text', heading: '5. Document Everything', text: 'Create standard operating procedures for all critical functions. A business that runs on systems is worth more.' },
      discuss('Ready to Plan Your Exit Strategy?'),
      { kind: 'text', heading: 'The Bottom Line', text: "Your exit from your business is inevitable. The only question is whether you'll be in control of how it happens—or whether circumstances will force your hand. The owners who exit successfully are the ones who start planning years in advance.\n\nDon't wait for a health scare, burnout, or market shift to force your decision. Start exploring your options today, and build a business that gives you choices when the time comes." },
    ],
  },
  {
    slug: '90-day-business-transformation-blueprint',
    title: 'The 90-Day Business Transformation Blueprint',
    category: 'Strategy & Goals',
    date: '2026-11-20',
    dateLabel: 'November 20, 2026',
    excerpt: "Real change doesn't take years—it takes focus. Explore a practical framework for organizing business priorities across 90 days.",
    image: '/images/legacy83/review-growth-iq.webp',
    imageAlt: 'Illustrative compass and drafting paper for planning',
    blocks: [
      { kind: 'text', text: "Most business owners believe transformation takes years. They've been sold the myth that meaningful change requires massive time investments. But here's the truth: What most businesses need isn't more time—it's more focus.\n\nIn 90 days, you can completely transform how your business operates. You can implement systems that scale, build a leadership team that performs, and create the foundation for sustainable growth. The key is knowing exactly what to focus on and in what order." },
      assessment('Ready for Your 90-Day Transformation?'),
      { kind: 'text', heading: 'The 90-Day Framework: Three 30-Day Sprints', text: '' },
      { kind: 'text', heading: '1. Days 1-30: Assess & Align', text: "The first 30 days are about getting crystal clear on where you are and where you're going. This isn't about making changes yet—it's about understanding what needs to change.\n\nComplete business diagnostic (financials, operations, team, systems)\nDefine your 90-day transformation goals (be specific and measurable)\nIdentify the 3 biggest bottlenecks holding you back\nAlign your leadership team around the vision" },
      { kind: 'text', heading: '2. Days 31-60: Build & Implement', text: "Now it's time to build. This is where you create the systems, processes, and structures that will transform your business.\n\nDocument core processes (sales, operations, customer service)\nImplement key systems (project management, CRM, financial tracking)\nDelegate decision-making authority to your leadership team\nEstablish weekly check-ins and accountability structures" },
      { kind: 'text', heading: '3. Days 61-90: Optimize & Scale', text: "The final 30 days are about optimizing what you've built and preparing for sustained growth.\n\nRefine processes based on real-world feedback\nTrain team members on new systems\nMeasure results against your 90-day goals\nPlan your next 90-day sprint" },
      { kind: 'text', heading: 'Progress to Review During Your Plan', text: 'Use these planning areas to set your own targets and review progress. Results depend on your business and implementation.\n\nIdentify operational improvements to measure\nDefine decisions the team can own\nClear documented processes for all key functions\nLeadership team empowered and aligned' },
      discuss('Ready to Transform Your Business in 90 Days?'),
      { kind: 'cta', heading: 'Transform Your Business in 90 Days', text: DISCUSS_TEXT, buttonText: 'Schedule Your Free Strategy Call', buttonHref: '/schedule-a-call' },
    ],
  },
  {
    slug: 'why-most-business-coaches-fail',
    title: 'Why Most Business Coaches Fail (And How to Find One That Works)',
    category: 'Strategy & Goals',
    date: '2026-11-15',
    dateLabel: 'November 15, 2026',
    excerpt: "The coaching industry is full of promises. Here's how to separate the real deal from the pretenders and find a coach who actually delivers results.",
    image: '/images/legacy83/review-learning.webp',
    imageAlt: 'Illustrative bookshelf with brass bookends',
    blocks: [
      { kind: 'text', text: "You've probably seen the ads: \"Scale to 7 figures!\" \"Work less, earn more!\" \"Transform your business in 30 days!\" The business coaching industry has exploded, and with it, a flood of self-proclaimed experts promising miracles.\n\nHere's the uncomfortable truth: most business coaching fails. Not because coaching doesn't work—it absolutely can—but because most coaches aren't qualified to do it." },
      assessment('Is Coaching Right for Your Business?'),
      { kind: 'text', heading: 'The 5 Reasons Most Business Coaches Fail', text: '' },
      { kind: 'text', heading: "1. They've Never Actually Built a Business", text: "This is the dirty secret of the coaching industry: many coaches have never built, scaled, or exited a real business. They've read books, taken courses, and gotten certifications—but they've never sat in your seat.\n\nWould you take fitness advice from someone who's never worked out? Then why take business advice from someone who's never built one?" },
      { kind: 'text', heading: '2. They Use Cookie-Cutter Playbooks', text: 'Your business is unique. Your challenges are unique. Your goals are unique. Yet most coaches apply the same generic framework to every client, regardless of industry, size, or situation.\n\nReal transformation requires custom solutions, not off-the-shelf programs.' },
      { kind: 'text', heading: '3. They Focus on Motivation, Not Mechanics', text: "Motivation feels good in the moment, but it doesn't build systems. It doesn't document processes. It doesn't create financial controls. You need someone who can teach you the mechanics of running a scalable business." },
      { kind: 'text', heading: "4. They Can't Prove Results", text: 'Ask a coach for specific, measurable results their clients have achieved. Most will give you vague testimonials or quote revenue numbers without context. Real coaches track and can prove ROI.' },
      { kind: 'text', heading: '5. They Promise Quick Fixes', text: "Real business transformation takes time. Anyone promising you'll \"10X your revenue in 90 days\" is either lying or planning to teach you unethical tactics that won't last." },
      { kind: 'text', heading: 'How to Find a Coach Who Actually Works', text: '' },
      { kind: 'text', heading: '1. Look for Real-World Experience', text: 'Your coach should have built and scaled actual businesses. Ask about their track record, their exits, their failures. Real experience includes setbacks and lessons learned the hard way.' },
      { kind: 'text', heading: '2. Demand Customized Solutions', text: 'Beware of coaches selling pre-packaged programs. Look for someone who does deep diagnostic work upfront and builds a custom roadmap for your specific situation.' },
      { kind: 'text', heading: '3. Insist on Measurable Outcomes', text: "Before you start, define what success looks like. Set specific, measurable goals. A good coach will hold you accountable to real metrics, not just \"feeling better about your business.\"" },
      { kind: 'text', heading: '4. Check References (The Right Way)', text: "Don't just read testimonials. Ask to speak with current and past clients. Ask specifically about results achieved and challenges faced. A coach with nothing to hide will gladly connect you." },
      { kind: 'text', heading: 'A Different Approach to Business Growth', text: "At Legacy 83, we don't call ourselves coaches—we're business transformation partners. We've built, scaled, and exited real businesses. We create custom strategies based on deep diagnostic work. And we measure our success by your measurable results." },
      { kind: 'cta', heading: 'Find a Business Partner Who Delivers Results', text: "Stop wasting money on coaching that doesn't work. Let's build something real together.", buttonText: 'Schedule Your Free Strategy Call', buttonHref: '/schedule-a-call' },
    ],
  },
  {
    slug: 'founder-to-ceo-mindset-shift',
    title: 'From Founder to CEO: Making the Mindset Shift',
    category: 'Leadership & Workforce',
    date: PUBLICATION_DATE,
    dateLabel: PUBLICATION_LABEL,
    excerpt: "Building a business requires one set of skills. Leading a business requires another. Here's how to make the transition successfully.",
    image: '/images/legacy83/review-events.webp',
    imageAlt: 'Illustrative business leadership conversation',
    blocks: [
      { kind: 'text', text: "You started as a founder. You were the chief everything officer—sales, operations, customer service, bookkeeping. You wore every hat, solved every problem, and made every decision. That scrappy, do-it-all mindset got you here.\n\nBut it's also what's holding you back.\n\nTo scale your business, you must evolve from founder to CEO. This isn't just a title change—it's a complete mindset transformation. And most entrepreneurs never make it." },
      assessment('Where Are You on the Founder-to-CEO Journey?'),
      { kind: 'text', heading: 'The 5 Critical Mindset Shifts', text: '' },
      { kind: 'text', heading: '1. From Doing to Deciding', text: "Founders do. CEOs decide. When you're doing the work, you're limited by your personal capacity. When you're making strategic decisions, you're limited only by your vision.\n\nThe shift: Stop asking \"How do I do this?\" Start asking \"Who should do this?\" and \"What outcome do we need?\"" },
      { kind: 'text', heading: '2. From Working IN to Working ON', text: "Founders get trapped working in the business—handling daily operations, solving immediate problems, managing crises. CEOs work on the business—designing systems, building culture, setting strategy.\n\nThe shift: Schedule 2 hours daily for \"on the business\" work. Protect this time fiercely." },
      { kind: 'text', heading: '3. From Individual Contributor to Team Builder', text: "Your value as a founder comes from your personal output. Your value as a CEO comes from your team's output. The best CEOs multiply their impact through others.\n\nThe shift: Measure your success by your team's results, not your personal accomplishments." },
      { kind: 'text', heading: '4. From Short-Term to Long-Term', text: "Founders live in the present—making payroll, closing deals, fighting fires. CEOs live in the future—building sustainable competitive advantages, developing talent, positioning for market shifts.\n\nThe shift: Spend 30% of your time on initiatives that won't pay off for 6-12 months." },
      { kind: 'text', heading: '5. From Control to Empowerment', text: "Founders control. CEOs empower. You can't scale if every decision runs through you. You must build systems and trust your team to execute.\n\nThe shift: Identify 5 decisions you make weekly that someone else should own. Delegate them." },
      { kind: 'text', heading: 'Why Most Founders Never Become CEOs', text: "The founder-to-CEO transition is the most difficult evolution in business. It requires letting go of what made you successful and embracing discomfort. Many entrepreneurs resist this shift because:\n\nIdentity crisis: Being the \"doer\" is who you are. Being a strategist feels less tangible.\n\nImposter syndrome: You don't feel qualified to be a \"CEO\"—so you keep doing operational work.\n\nShort-term pain: Delegation initially slows things down. It feels inefficient.\n\nNo model: You've never seen what great CEO leadership looks like." },
      discuss('Ready to Make the Founder-to-CEO Shift?'),
    ],
  },
  {
    slug: 'building-business-that-outlives-you',
    title: 'Building a Business That Outlives You',
    category: 'Succession & Legacy',
    date: PUBLICATION_DATE,
    dateLabel: PUBLICATION_LABEL,
    excerpt: "Legacy isn't about what you accumulate—it's about what you leave behind. Here's how to build a business that endures for generations.",
    image: '/images/legacy83/review-continuity.webp',
    imageAlt: 'Seedling representing continuity and long-term growth',
    blocks: [
      { kind: 'text', text: "Most business owners think about legacy in terms of wealth—how much money they'll pass to their children, the properties they'll own, the accounts they'll leave behind. But true legacy is different.\n\nReal legacy is building something that continues to create value long after you're gone. It's creating opportunities for people you'll never meet. It's building systems, culture, and purpose that outlast any single person.\n\nThe question isn't \"How much can I extract from this business?\" The question is \"What can I build that will endure?\"" },
      assessment('What Legacy Are You Building?'),
      { kind: 'text', heading: 'The Four Pillars of an Enduring Business', text: '' },
      { kind: 'text', heading: '1. Purpose Beyond Profit', text: "Businesses built only to make money don't inspire loyalty. They don't attract the best talent. They don't create raving fans. But businesses built around a genuine purpose—the desire to solve real problems, serve real people, make a real difference—become movements.\n\nAsk yourself: If profit were guaranteed, what would we still do? That's your purpose." },
      { kind: 'text', heading: '2. Culture That Transcends People', text: "Great culture isn't about ping-pong tables or free snacks. It's about shared values that guide decisions when no one is watching. It's about how you treat people, how you handle failure, how you celebrate success.\n\nDocument your values. Hire for them. Fire for violating them. Make culture your competitive advantage." },
      { kind: 'text', heading: '3. Systems That Survive Turnover', text: 'Tribal knowledge dies when people leave. Documented systems endure. The businesses that last are the ones where key processes exist independently of any single person.\n\nEvery critical function should have written procedures, training programs, and quality standards.' },
      { kind: 'text', heading: '4. Leaders Who Carry the Torch', text: "Your legacy lives or dies with your leadership team. Are you developing people who believe in the mission? Who can make decisions aligned with your values? Who will continue building when you're not there?\n\nInvest in leadership development. Your legacy depends on the people you develop, not just the wealth you accumulate." },
      { kind: 'text', heading: 'The Wealth vs. Legacy Mindset', text: "Wealth-Only Mindset\n\nMaximize short-term extraction\nKeep knowledge and power centralized\nBuild around personal brand\nExit strategy: sell and walk away\nBusiness dies or declines after exit\n\nLegacy Mindset\n\nBuild sustainable value creation\nDistribute knowledge and authority\nBuild around shared purpose\nExit strategy: ensure continuity\nBusiness thrives for generations\n\nHere's the beautiful irony: businesses built for legacy often create more wealth than those built only for profit. Why? Because purpose attracts talent. Systems create efficiency. Culture drives retention. These are the ingredients of sustainable competitive advantage." },
      { kind: 'text', heading: 'Ready to Build Something That Lasts?', text: 'At Legacy 83, we help business owners transform their companies from personal operations into enduring institutions. We guide you through building the systems, culture, and leadership team that will carry your vision forward for generations.' },
    ],
  },
  {
    slug: 'hidden-cost-being-indispensable',
    title: 'The Hidden Cost of Being Indispensable',
    category: 'Operations & Growth',
    date: PUBLICATION_DATE,
    dateLabel: PUBLICATION_LABEL,
    excerpt: "Being the go-to person for everything feels good—until it doesn't. Here's why being indispensable is actually holding you back and costing you your freedom.",
    image: '/images/legacy83/review-resources.webp',
    imageAlt: 'Notebook representing business systems and operations',
    blocks: [
      { kind: 'text', text: "It starts innocently enough. You're the founder. You know everything about the business. People come to you with questions, and you have answers. Solving problems feels good. Being needed feels important.\n\nBut slowly, almost imperceptibly, you become trapped. The business can't function without you. Every decision requires your input. Your phone buzzes constantly. Your \"vacations\" are just working from different locations.\n\nYou've built yourself a very expensive prison." },
      assessment('Is Your Business Trapping You?'),
      { kind: 'text', heading: 'The Real Costs of Being Indispensable', text: '' },
      { kind: 'text', heading: '1. Financial Cost: Lower Business Valuation', text: "When your business depends on you, it's worth less. Much less. Buyers discount—or walk away from—businesses that can't operate without the founder. You might be leaving millions on the table when it's time to exit." },
      { kind: 'text', heading: '2. Time Cost: No Real Freedom', text: "You didn't start a business to work 80-hour weeks indefinitely. But that's exactly what indispensability requires. You can't take real vacations. You can't unplug. You're always on call." },
      { kind: 'text', heading: '3. Risk Cost: Single Point of Failure', text: 'What happens if you get sick? Have a family emergency? Want to retire? If everything depends on you, any disruption becomes a crisis.' },
      { kind: 'text', heading: '4. Growth Cost: The Ceiling', text: 'Your business can only grow as much as you can personally handle. Once you hit your capacity ceiling, growth stops. The only way to break through is to become dispensable.' },
      { kind: 'text', heading: 'The Paradox: You Must Become Dispensable to Scale', text: "Here's the counterintuitive truth: your goal should be to make yourself completely unnecessary to the day-to-day operations of your business. Not less involved—unnecessary.\n\nThis doesn't mean abandoning your business. It means elevating your role from operator to owner. From doing the work to designing the systems that do the work. From solving problems to preventing them.\n\nThe Mindset Shift\n\nYour value isn't in what you do—it's in what you build that others can do." },
      { kind: 'text', heading: 'How to Become Dispensable (The Right Way)', text: 'Document everything: Turn your knowledge into written procedures anyone can follow.\n\nHire people smarter than you: Stop trying to be the expert in everything.\n\nDelegate decisions, not just tasks: Give people authority, not just assignments.\n\nBuild systems, not dependencies: Create processes that work without you.' },
      { kind: 'text', heading: 'Ready to Break Free?', text: 'At Legacy 83, we help business owners escape the indispensability trap. We guide you through systematically building systems, teams, and processes that free you from day-to-day operations—without sacrificing business performance.' },
    ],
  },
];

/** "December 2026" style label for an ISO yyyy-mm-dd date, parsed by hand
 *  so the rendered month never shifts with the reader's timezone. */
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export function legacy83MonthYear(isoDate: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate);
  if (!match) return '';
  const month = MONTH_NAMES[Number(match[2]) - 1];
  return month ? `${month} ${match[1]}` : '';
}

export function legacy83JournalSlug(title: string): string {
  return title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

function articleSections(article: Legacy83JournalArticle): TenantSiteSection[] {
  const sections: TenantSiteSection[] = [
    { id: `legacy83-journal-${article.slug}-hero`, type: 'hero', visible: true, settings: { variant: 'editorial' },
      content: { eyebrow: `${article.category} · ${article.dateLabel}`, title: article.title,
        text: article.excerpt, image: article.image, imageAlt: article.imageAlt,
        buttonText: 'Back to The Legacy Journal', buttonHref: '/journal' } },
  ];
  article.blocks.forEach((block, index) => {
    if (block.kind === 'cta') {
      sections.push({ id: `legacy83-journal-${article.slug}-cta-${index}`, type: 'cta', visible: true, settings: {},
        content: { title: block.heading, text: block.text, buttonText: block.buttonText, buttonHref: block.buttonHref } });
    } else {
      sections.push({ id: `legacy83-journal-${article.slug}-body-${index}`, type: 'rich_text', visible: true, settings: {},
        content: { title: block.heading || '', text: block.text } });
    }
  });
  return sections;
}

export function buildLegacy83FullArticlePage(article: Legacy83JournalArticle): TenantSitePage {
  return {
    id: `legacy83-journal-${article.slug}`, slug: `/legacy-journal/${article.slug}`, title: article.title,
    showInNavigation: false,
    seo: { title: `${article.title} | Legacy 83 Business`, description: article.excerpt },
    sections: articleSections(article),
  };
}

/** The "Read the full articles" index section for the journal page. */
export function buildLegacy83FullArticlesSection(): TenantSiteSection {
  return {
    id: 'journal-full-articles', type: 'journal', visible: true, settings: {},
    content: {
      title: 'Read the full articles',
      items: LEGACY83_FULL_ARTICLES.map(article => ({
        title: article.title, category: article.category, date: article.date,
        excerpt: article.excerpt, image: article.image, imageAlt: article.imageAlt,
        href: `/legacy-journal/${article.slug}`, articleHref: `/legacy-journal/${article.slug}`,
        buttonText: 'Read more →',
      })),
    },
  };
}

/**
 * A journal-feed perspective page. The feed entries in the published
 * config are complete as published — their full text is the excerpt — so
 * the article page renders that complete entry under its own dated hero.
 */
export function buildLegacy83FeedArticlePage(item: Record<string, unknown>): TenantSitePage {
  const title = typeof item.title === 'string' ? item.title : '';
  const slug = legacy83JournalSlug(title);
  const category = typeof item.category === 'string' ? item.category : '';
  const date = typeof item.date === 'string' ? item.date : PUBLICATION_DATE;
  const excerpt = typeof item.excerpt === 'string' ? item.excerpt : '';
  return {
    id: `legacy83-journal-feed-${slug}`, slug: `/legacy-journal/${slug}`, title,
    showInNavigation: false,
    seo: { title: `${title} | Legacy 83 Business`, description: excerpt },
    sections: [
      { id: `legacy83-journal-feed-${slug}-hero`, type: 'hero', visible: true, settings: { variant: 'editorial' },
        content: { eyebrow: `${category} · ${legacy83MonthYear(date)}`, title,
          image: typeof item.image === 'string' ? item.image : '', imageAlt: typeof item.imageAlt === 'string' ? item.imageAlt : title,
          ...(typeof item.imageSegment === 'number' ? { imageSegment: item.imageSegment } : {}),
          buttonText: 'Back to The Legacy Journal', buttonHref: '/journal' } },
      { id: `legacy83-journal-feed-${slug}-body`, type: 'rich_text', visible: true, settings: {},
        content: { title: '', text: excerpt } },
    ],
  };
}
