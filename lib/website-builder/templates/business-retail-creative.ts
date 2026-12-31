import { getTemplateSummary } from '../template-catalog';
import {
  booking, contactForm, cta, faq, features, gallery, hero, page, pricing, products, richText, services, stats, testimonial,
  type TemplateDefinition,
} from './shared';

export const consultingTemplate: TemplateDefinition = {
  summary: getTemplateSummary('business-consulting')!,
  footerDescription: 'NorthPeak Business Consulting helps owners of $500K–$10M companies grow with clear strategy, clean operations, and financial clarity — engagements scoped in weeks and measured in numbers.',
  contactEmail: 'hello@northpeak.example',
  contactPhone: '(555) 014-1180',
  location: 'Working with clients nationwide, based in the Midwest',
  seoKeywords: ['business consulting', 'growth strategy', 'operations consulting', 'fractional CFO', 'small business advisor'],
  pages: [
    page('tpl-consulting-home', '/', 'Home', 'NorthPeak Business Consulting — strategy, operations, and financial clarity for growing companies.', [
      hero('Grow the business you meant to build', 'Strategy, operations, and financial clarity for owners doing $500K–$10M — engagements scoped in weeks, measured in numbers, not slide decks.', 'NorthPeak Business Consulting', 'Book a discovery call', '/contact', 'A confident business consultant reviewing growth charts with a company owner in a bright modern office', { text: 'See engagements', href: '/pricing' }),
      services('What we fix', 'Three practices, one standard: every engagement ends with a number that moved and a system that keeps it moved.', [
        { title: 'Growth Strategy', description: 'A 90-day plan built from your actual numbers — which customers, which offers, which channels — sequenced so cash flow funds the growth.', price: 'From $4,800', href: '/services', buttonText: 'Learn more' },
        { title: 'Operations Systems', description: 'Documented processes, sane handoffs, and a weekly operating rhythm that lets the business run without the owner in every decision.', price: 'From $6,500', href: '/services', buttonText: 'Learn more' },
        { title: 'Financial Clarity', description: 'Fractional CFO work: pricing, margins, and a 13-week cash view that ends surprise months.', price: 'From $1,900/mo', href: '/services', buttonText: 'Learn more' },
      ]),
      features('How an engagement runs', 'No mystery, no open-ended billing. You always know the week, the work, and the number we are chasing.', [
        { title: 'Week 1–2: Diagnose', description: 'We read your financials, interview your team, and map the constraint. You get the findings whether or not we continue.' },
        { title: 'Week 3–10: Build', description: 'We install the plan inside your business — with your team, in your tools — not in a binder delivered at the end.' },
        { title: 'Week 11–12: Hand over', description: 'Your team runs the system for two weeks with us on call. Then we leave, and it keeps working.' },
      ]),
      stats('Client results, trailing three years', [
        { label: 'Clients served', value: '140+' },
        { label: 'Median revenue growth, year one', value: '+31%' },
        { label: 'Owners who took a real vacation', value: '89%' },
        { label: 'Engagements renewed or extended', value: '72%' },
      ]),
      testimonial('“NorthPeak found the leak in our pricing in week one. By month four we had grown revenue a third — with the same team, working fewer weekends.”', '— Sarah K., owner, regional logistics company'),
      cta('Start with a 30-minute discovery call', 'Bring one problem. Leave with a diagnosis and a fixed-price proposal — whether you hire us or not.', 'Book a discovery call', '/contact'),
    ]),
    page('tpl-consulting-services', '/services', 'Services', 'NorthPeak practices — growth strategy, operations systems, and financial clarity.', [
      hero('Services that end in numbers', 'Every service lists its deliverable and its measure. If we cannot name the number it should move, we do not sell it.', 'Services', 'Book a discovery call', '/contact', 'A consultant facilitating a strategy session with sticky notes and financial charts on a glass wall'),
      services('Growth strategy', 'For owners who are busy, profitable-ish, and stuck at a ceiling.', [
        { title: '90-Day Growth Plan', description: 'Customer and offer analysis, pricing review, and a sequenced quarter of moves your team can actually execute.', price: 'From $4,800' },
        { title: 'Market Expansion Study', description: 'A go/no-go analysis of the new location, product line, or acquisition — with the numbers a bank would ask for.', price: 'From $5,500' },
      ]),
      services('Operations & finance', 'For owners the business cannot run without — yet.', [
        { title: 'Operations Systems Build', description: 'Process documentation, role clarity, and a weekly rhythm that surfaces problems while they are still small.', price: 'From $6,500' },
        { title: 'Fractional CFO', description: 'Monthly financial review, pricing and margin work, and a rolling 13-week cash forecast.', price: 'From $1,900/mo' },
        { title: 'Exit Readiness', description: 'Twelve months of preparation that makes a business sellable — clean books, transferable systems, an owner who can leave.', price: 'From $7,200' },
      ]),
      faq('Buyer questions', [
        { question: 'Who is this not for?', answer: 'Pre-revenue startups and owners looking for a report to shelve. Our work needs a running business and an owner who will sit in the weekly meeting.' },
        { question: 'Do you work in our industry?', answer: 'We work across services, trades, light manufacturing, and professional firms. The constraint in a growing business is rarely industry-specific — it is usually pricing, process, or the owner’s calendar.' },
        { question: 'What does the discovery call cost?', answer: 'Nothing. Thirty minutes, a real diagnosis, and a fixed-price proposal in writing within two business days.' },
      ]),
      cta('Your constraint has a name', 'Most owners find it in the first thirty minutes. Book the call and find yours.', 'Book a discovery call', '/contact'),
    ]),
    page('tpl-consulting-about', '/about', 'About', 'The operators behind NorthPeak Business Consulting.', [
      hero('Operators, not theorists', 'NorthPeak’s consultants have each run a business with payroll, debt, and a landlord. That is the entire hiring standard.', 'About NorthPeak', 'Book a discovery call', '/contact', 'A small team of consultants collaborating around a table with laptops and coffee in a modern office'),
      richText('Founded by an owner who got stuck', 'Founder Daniel Reyes grew a commercial services company from $400K to $6M — and spent two of those years as the bottleneck in every decision. The systems that freed him became NorthPeak’s method. Today the firm is six operators strong, works with twelve clients at a time, and turns away engagements it cannot measurably improve. That discipline is the product.', 'A founder reviewing a wall of process maps and growth milestones in a bright office'),
      stats('The firm', [
        { label: 'Consultants, all ex-operators', value: '6' },
        { label: 'Clients at a time, maximum', value: '12' },
        { label: 'Years in practice', value: '9' },
        { label: 'Proposals that end in “don’t hire us”', value: '1 in 5' },
      ]),
      testimonial('“They told us not to hire them until we fixed our bookkeeping — then told us exactly how. Six months later we hired them. That honesty is the whole review.”', '— Tom & Alicia B., manufacturing clients'),
      cta('Meet us on a discovery call', 'Thirty minutes with a consultant, not a salesperson.', 'Book a discovery call', '/contact'),
    ]),
    page('tpl-consulting-pricing', '/pricing', 'Engagements', 'NorthPeak engagement pricing — fixed fees, written scope, no hourly billing.', [
      hero('Fixed fees. Written scope.', 'Every engagement is quoted as a fixed fee against named deliverables. If the scope grows, you approve the change in writing before the work — never after, on an invoice.', 'Engagements', 'Book a discovery call', '/contact', 'A clear engagement proposal document on a desk beside a pen and a cup of coffee'),
      pricing('Standard engagements', 'Most clients start with one. All include the diagnostic findings, yours to keep regardless.', [
        { title: '90-Day Growth Plan', price: '$4,800', description: 'One-time. Analysis, plan, and two working sessions with your leadership team.' },
        { title: 'Operations Systems Build', price: '$6,500', description: 'Twelve weeks. Process build, team training, and the two-week handover.' },
        { title: 'Fractional CFO', price: '$1,900/mo', description: 'Ongoing. Monthly close review, cash forecast, and pricing support. Cancel with 30 days’ notice.' },
        { title: 'Exit Readiness', price: '$7,200', description: 'Twelve months of preparation, quarterly milestones, broker-ready documentation.' },
      ]),
      faq('Pricing questions', [
        { question: 'Do you bill hourly?', answer: 'Never. Fixed fees against written deliverables — you approve the whole cost before we begin.' },
        { question: 'Is there a guarantee?', answer: 'If the diagnostic shows we cannot move your number, we say so and do not take the engagement. For builds, the handover is not complete until your team runs the system unaided for two weeks.' },
        { question: 'Can we pay in installments?', answer: 'Yes — most engagements split into thirds aligned to the diagnose, build, and handover phases.' },
      ]),
      cta('Get your fixed-price proposal', 'One discovery call, one written proposal, two business days.', 'Book a discovery call', '/contact'),
    ]),
    page('tpl-consulting-contact', '/contact', 'Contact', 'Book a NorthPeak discovery call or ask a question.', [
      hero('Tell us where it hurts', 'One honest paragraph about the business and the problem is plenty. A consultant — not a bot, not a salesperson — replies within one business day.', 'Contact', 'Send a message', '/contact', 'A consultant taking notes during a video call with a business owner'),
      contactForm('Request a discovery call'),
      richText('Prefer email?', 'Write to hello@northpeak.example with your revenue range and your constraint in one sentence. You will get a direct reply and, if we are not the right help, a referral to who is.', 'A tidy desk with a laptop showing a short, clear email being composed'),
    ]),
  ],
};

export const fitnessTemplate: TemplateDefinition = {
  summary: getTemplateSummary('fitness-wellness')!,
  footerDescription: 'IronWorks Fitness Studio is a small-group strength and conditioning studio — coached sessions, capped class sizes, and memberships with no year-long lock-in.',
  contactEmail: 'train@ironworks.example',
  contactPhone: '(555) 014-6650',
  location: 'Unit 4, 900 Foundry District — classes from 5:30 a.m.',
  seoKeywords: ['gym', 'fitness studio', 'strength training', 'small group classes', 'personal training'],
  pages: [
    page('tpl-fitness-home', '/', 'Home', 'IronWorks Fitness Studio — small-group strength training with real coaching. First class free.', [
      hero('Your first class is on us', 'Small-group strength and conditioning with coaches who program every session — no mirrors-and-machines anonymity, no year-long lock-in.', 'IronWorks Fitness Studio', 'Claim a free class', '/contact', 'A bright fitness studio where a coach guides a small group through barbell training, energetic and welcoming', { text: 'See memberships', href: '/pricing' }),
      services('Train with a coach, every session', 'Classes are capped at ten, programmed in four-week blocks, and scaled to your level on the day — beginner to competitor.', [
        { title: 'Strength Foundations', description: 'Squat, hinge, press, pull — the big lifts taught properly, in a group small enough for real coaching.', price: 'All levels', href: '/services', buttonText: 'Class details' },
        { title: 'Conditioning', description: 'Sleds, ropes, intervals, and engine work that makes stairs feel easy again.', price: 'All levels', href: '/services', buttonText: 'Class details' },
        { title: 'Mobility & Recovery', description: 'The session your joints have been asking for — range of motion, breath, and tissue care.', price: 'All levels', href: '/services', buttonText: 'Class details' },
        { title: 'Personal Training', description: 'One-to-one programming and coaching for specific goals, events, or comebacks.', price: 'From $60/session', href: '/services', buttonText: 'Class details' },
      ]),
      features('Why small-group works', 'The accountability of a class, the attention of a coach, the price of neither extreme.', [
        { title: 'Capped at ten', description: 'Every class. Your coach knows your weights, your injuries, and your name.' },
        { title: 'Programmed, not random', description: 'Four-week training blocks with progressions you can see on the board — and in the mirror.' },
        { title: 'No lock-in contracts', description: 'Month-to-month memberships. Pause anytime. We earn the renewal every four weeks.' },
      ]),
      testimonial('“I have joined four gyms and quit four gyms. IronWorks is the first place that noticed when I missed a Tuesday — and the first program that actually progressed.”', '— Chris D., member for 2 years'),
      gallery('Inside IronWorks', 'A bright strength studio: barbells on platforms, a coach correcting a deadlift, and members high-fiving after a conditioning finisher'),
      cta('Try the free class. Judge us on it.', 'Pick any Foundations or Conditioning session this week. Arrive ten minutes early; bring water and indoor shoes.', 'Claim a free class', '/contact'),
    ]),
    page('tpl-fitness-services', '/services', 'Classes', 'IronWorks classes — what each session is, who it is for, and when it runs.', [
      hero('Classes with a plan behind them', 'Every session belongs to a four-week block with a purpose. Drop into one class and you will feel it; follow the block and you will measure it.', 'Classes', 'Claim a free class', '/contact', 'A coach writing the day’s programmed workout on a studio whiteboard before sunrise'),
      services('The weekly lineup', 'All classes 55 minutes, capped at ten members, scaled by your coach on the day.', [
        { title: 'Strength Foundations', description: 'Mon · Wed · Fri — the big lifts, taught and loaded progressively.', price: '5:30a · 7a · 12p · 5:30p · 6:45p' },
        { title: 'Conditioning', description: 'Tue · Thu · Sat — intervals, sleds, and engine work.', price: '5:30a · 7a · 12p · 5:30p' },
        { title: 'Mobility & Recovery', description: 'Sun mornings and Wednesday evenings — joints, breath, tissue.', price: 'Wed 6:45p · Sun 9a' },
        { title: 'Open Gym', description: 'Members train the week’s programming on their own schedule, coach on the floor.', price: 'Daily 5a–9p' },
        { title: 'Personal Training', description: 'One-to-one, by appointment, with monthly progress testing.', price: 'From $60/session' },
      ]),
      richText('Scaled means scaled', 'New to barbells? Your Foundations session starts with a dowel and a coach’s full attention. Training for a meet? Your block peaks when you need it to. Scaling is not a lesser workout — it is the same workout at your edge, and finding that edge is the coach’s job.', 'A coach attentively scaling a barbell lift for a beginner while experienced members train nearby'),
      faq('Class questions', [
        { question: 'I have never lifted. Where do I start?', answer: 'With the free class — pick Foundations. Your first two weeks are technique-first, and every weight is chosen with your coach.' },
        { question: 'What should I bring?', answer: 'Indoor shoes, a water bottle, and yourself ten minutes early. We provide everything else, including towels and lockers.' },
        { question: 'Can I pause my membership?', answer: 'Anytime, from your account, effective immediately — travel, illness, life. No fees, no forms, no phone call required.' },
      ]),
      cta('The hardest part is the first class', 'So the first one is free, and a coach will be expecting you by name.', 'Claim a free class', '/contact'),
    ]),
    page('tpl-fitness-about', '/about', 'About', 'Why IronWorks caps its classes and coaches every session.', [
      hero('A studio built on a complaint', 'IronWorks exists because our founder spent years in big gyms where nobody knew her name, her program, or whether she showed up. We built the opposite.', 'About IronWorks', 'Claim a free class', '/contact', 'The IronWorks coaching team standing together in their bright studio, arms crossed, smiling'),
      richText('Ten people, one coach, one plan', 'Head coach and founder Rae Okafor opened IronWorks in 2019 with a single rule: no session runs without a coach, and no class exceeds ten people. Membership is capped at 220 so the floor never becomes a warehouse. It costs us growth. It buys our members progress — the average member adds 40 pounds to their deadlift in year one, and 8 in 10 are still members in year two.', 'A head coach reviewing a member’s progress chart with her after a session'),
      stats('IronWorks in numbers', [
        { label: 'Max class size', value: '10' },
        { label: 'Total membership cap', value: '220' },
        { label: 'Members still here in year two', value: '8 in 10' },
        { label: 'Coaches on staff', value: '5' },
      ]),
      testimonial('“Rae noticed my squat pattern was off before my knee ever complained. That is what coaching means. I am stronger at 52 than I was at 35.”', '— Margaret H., member since 2020'),
      cta('Come meet your coach', 'The free class includes a fifteen-minute goal chat. No pitch — a plan.', 'Claim a free class', '/contact'),
    ]),
    page('tpl-fitness-pricing', '/pricing', 'Memberships', 'IronWorks memberships — three tiers, month-to-month, pause anytime.', [
      hero('Memberships without the fine print', 'Month-to-month, pause anytime, cancel from your account. The price you see is the price — no enrollment fee, no annual “maintenance” surprise.', 'Memberships', 'Claim a free class', '/contact', 'A member checking the class schedule on a studio app while holding a gym bag'),
      pricing('Pick your rhythm', 'Every tier includes open gym and the full class schedule. Switch tiers anytime — life changes, training adapts.', [
        { title: 'Foundation — 8 classes/mo', price: '$119/mo', description: 'Two coached sessions a week plus open gym. The consistency tier.' },
        { title: 'Unlimited', price: '$169/mo', description: 'Every class, every day, plus a quarterly progress assessment with your coach. Most popular.' },
        { title: 'Unlimited + PT', price: '$289/mo', description: 'Unlimited classes plus two personal-training sessions a month and individualized programming.' },
      ]),
      faq('Membership questions', [
        { question: 'Is there an enrollment fee?', answer: 'No. No enrollment fee, no annual fee, no cancellation fee. The tier price is the whole price.' },
        { question: 'What if I travel or get sick?', answer: 'Pause from your account in ten seconds. Paused months are not billed, and your rate is locked while you are away.' },
        { question: 'Do classes roll over?', answer: 'On the Foundation tier, unused classes roll one month forward — because a missed week should not cost you twice.' },
      ]),
      cta('Start with free. Stay because it works.', 'Claim the free class first. Membership talk can wait until you have trained here.', 'Claim a free class', '/contact'),
    ]),
    page('tpl-fitness-contact', '/contact', 'Contact', 'Claim your free IronWorks class or ask us anything.', [
      hero('Claim your free class', 'Tell us which class and when — we will confirm by text and have a coach expecting you. Questions about injuries, experience, or anything else? Ask here too.', 'Contact', 'Send a message', '/contact', 'A friendly coach greeting a new member at the studio entrance with a handshake'),
      contactForm('Claim a free class / ask a question'),
      richText('Find the studio', 'Unit 4, 900 Foundry District — entrance under the iron arch, parking in the shared lot. Doors open 5 a.m. daily for members.', 'The entrance of a fitness studio under a distinctive iron archway in a converted industrial district'),
    ]),
  ],
};

export const retailTemplate: TemplateDefinition = {
  summary: getTemplateSummary('retail-store')!,
  footerDescription: 'Juniper & Co. Home Goods is an independent shop for small-batch kitchen, bath, and table goods from independent makers — shipped in two days or ready for pickup this afternoon.',
  contactEmail: 'shop@juniperandco.example',
  contactPhone: '(555) 014-2075',
  location: '52 Willow Street — open every day',
  seoKeywords: ['home goods store', 'kitchen goods', 'independent makers', 'gift shop', 'local pickup'],
  pages: [
    page('tpl-retail-home', '/', 'Home', 'Juniper & Co. Home Goods — small-batch kitchen, bath, and table goods from independent makers.', [
      hero('A home that works as good as it looks', 'Small-batch home goods from independent makers — kitchen, bath, and table — shipped in two days or ready for pickup this afternoon.', 'Juniper & Co. Home Goods', 'Shop bestsellers', '/shop', 'A bright home goods shop with wooden shelves of handmade ceramics, linens, and kitchen tools in warm daylight', { text: 'Our story', href: '/about' }),
      products('This season’s bestsellers', 'Made in small batches by 34 independent makers. When a batch sells out, we say so — and we say when the next one lands.', [
        { name: 'Stoneware Dinner Plates, Set of 4', offerId: 'offer_juniper_stoneware_dinner_plates', price: '$68', href: '/shop', buttonText: 'View product', description: 'Hand-glazed in small batches; no two sets exactly alike. Dishwasher and oven safe.' },
        { name: 'Linen Kitchen Towels, Set of 3', offerId: 'offer_juniper_linen_kitchen_towels', price: '$28', href: '/shop', buttonText: 'View product', description: 'Stonewashed flax that gets softer every wash. The towel our staff all own.' },
        { name: 'Walnut Serving Board', offerId: 'offer_juniper_walnut_serving_board', price: '$54', href: '/shop', buttonText: 'View product', description: 'From reclaimed orchard wood, finished with food-safe oil. Doubles as the gift that always lands.' },
        { name: 'Beeswax Pantry Wraps, Set of 5', offerId: 'offer_juniper_beeswax_pantry_wraps', price: '$19', href: '/shop', buttonText: 'View product', description: 'The plastic-wrap replacement that actually works, in prints from a local textile artist.' },
      ]),
      features('Shopping, the way it should feel', 'Clear prices, honest stock counts, and people who use what they sell.', [
        { title: 'Pickup today', description: 'Order by 2 p.m. and your goods are wrapped and waiting by close. We text when ready.' },
        { title: 'Two-day shipping', description: 'Flat $6 under $75, free above — packed in paper, never plastic, and tracked door to door.' },
        { title: '60-day returns', description: 'Live with it first. If it does not earn its place in your home, bring it back within 60 days.' },
      ]),
      richText('Thirty-four makers, one standard', 'Every item in the shop is made by an independent maker we can name, in batches small enough that quality stays personal. We visit the studios, we test the goods in our own kitchens, and we publish the maker on every product — because a home filled with known hands feels different.', 'A potter shaping a stoneware plate on a wheel in a sunlit studio workshop'),
      testimonial('“The serving board I bought for a wedding gift never left my house — I had to order a second one for the couple. The pickup text came in forty minutes.”', '— Lydia F., customer since 2022'),
      cta('The new maker drop lands Friday', 'Join the shop list for first look at small batches — the good ones go in a weekend.', 'Shop the collection', '/shop'),
    ]),
    page('tpl-retail-shop', '/shop', 'Shop', 'Shop Juniper & Co. — kitchen, bath, and table goods from independent makers.', [
      hero('The whole shop, on one shelf', 'Every product lists its maker, its materials, and its real stock count. Sold out means sold out — and the restock date is printed right there.', 'Shop', 'Ask about a product', '/contact', 'Shelves of a bright home goods store arranged with ceramics, glassware, and folded linens'),
      products('Kitchen', 'Tools and tableware tested in our own kitchens first.', [
        { name: 'Stoneware Dinner Plates, Set of 4', offerId: 'offer_juniper_stoneware_dinner_plates', price: '$68', description: 'Hand-glazed stoneware by Alvarez Ceramics. In stock.' },
        { name: 'Cast Iron Skillet, 10-inch', offerId: 'offer_juniper_cast_iron_skillet', price: '$92', description: 'Pre-seasoned, milled smooth, made to be inherited.' },
        { name: 'Linen Kitchen Towels, Set of 3', offerId: 'offer_juniper_linen_kitchen_towels', price: '$28', description: 'Stonewashed flax by Meadow Textiles.' },
        { name: 'Walnut Serving Board', offerId: 'offer_juniper_walnut_serving_board', price: '$54', description: 'Reclaimed orchard wood by Hartwood Goods.' },
      ]),
      products('Bath & home', 'Small comforts, made properly.', [
        { name: 'Beeswax Pantry Wraps, Set of 5', offerId: 'offer_juniper_beeswax_pantry_wraps', price: '$19', description: 'Local textile prints, washable and reusable for a year.' },
        { name: 'Tallow & Sage Soap, Set of 3', offerId: 'offer_juniper_tallow_sage_soap', price: '$24', description: 'Cold-process bars from Fern Hollow Farm.' },
        { name: 'Wool Dryer Balls, Set of 4', offerId: 'offer_juniper_wool_dryer_balls', price: '$18', description: 'The laundry upgrade nobody regrets.' },
        { name: 'Hand-Poured Soy Candle', offerId: 'offer_juniper_soy_candle', price: '$26', description: 'Cedar and clove, 45-hour burn, reusable glass.' },
      ]),
      faq('Shopping questions', [
        { question: 'How does pickup work?', answer: 'Choose pickup at checkout; we wrap your order and text you when it is ready — usually within two hours, always the same day for orders before 2 p.m.' },
        { question: 'What is your return policy?', answer: 'Sixty days, no questions, full refund to your original payment. Used is fine — we would rather you live with it first.' },
        { question: 'Can I send a gift?', answer: 'Yes — gift wrap is free, notes are handwritten, and prices never appear in the box.' },
      ]),
      cta('Shopping for someone particular?', 'Tell us about them and the budget — we will suggest three things we would give our own people.', 'Ask the shop', '/contact'),
    ]),
    page('tpl-retail-about', '/about', 'About', 'How Juniper & Co. chooses its makers and its goods.', [
      hero('A shop built on knowing the makers', 'Juniper & Co. opened in 2020 in a former hardware store, with twelve makers and a stubborn rule: nothing on the shelf we cannot trace to a pair of hands.', 'Our story', 'Shop the collection', '/shop', 'The founder of a home goods shop arranging handmade ceramics on wooden shelves'),
      richText('Why small batches cost what they cost', 'A plate made by a person in a studio costs more than a plate made by a line — and lasts longer, feels better, and keeps a craft alive in our region. We price fairly to the maker first: our makers set their wholesale price, we add a standard margin, and we publish both numbers on request. That transparency is the shop’s whole personality.', 'Hands carefully glazing ceramic bowls in a maker’s studio, rows of finished pieces behind'),
      stats('The shop in numbers', [
        { label: 'Independent makers', value: '34' },
        { label: 'Share of goods made within 300 miles', value: '78%' },
        { label: 'Average pickup wait', value: 'Under 2 hrs' },
        { label: 'Returns, last year', value: '1.9%' },
      ]),
      testimonial('“You can feel the difference between this shop and a warehouse website the moment you pick something up. Everything here has a person behind it.”', '— City Living magazine, Best of the City'),
      cta('Meet the makers, in person', 'Maker Saturdays run monthly — demonstrations, seconds sales, and coffee. Dates are on the shop board and in the newsletter.', 'Visit the shop', '/contact'),
    ]),
    page('tpl-retail-services', '/services', 'Services', 'Juniper & Co. services — gift registry, wrapping, and home styling help.', [
      hero('More than a shelf', 'Registries, wrapping, and a stylist who will come to your kitchen — the services that make a shop a neighbor.', 'Services', 'Ask us anything', '/contact', 'A shop assistant beautifully wrapping a gift with kraft paper and twine at a wooden counter'),
      services('Shop services', 'All free unless noted — neighbors first, transactions second.', [
        { title: 'Gift Registry', description: 'Weddings, housewarmings, and new babies — a list your people can actually shop, in store or online.', price: 'Free' },
        { title: 'Gift Wrapping', description: 'Kraft, twine, and a sprig of whatever is in season. Handwritten notes included.', price: 'Free' },
        { title: 'Kitchen Setup Consult', description: 'Moving or starting over? A one-hour session that builds the essential kit for how you actually cook.', price: '$40, credited to purchases over $200' },
        { title: 'Maker Commissions', description: 'Many of our makers take commissions — dining sets, wedding registries of one-offs, business gifts.', price: 'By quote' },
      ]),
      faq('Service questions', [
        { question: 'How does the registry work?', answer: 'Build it in store with a coffee in hand, or start online and refine with us. Guests see real stock, and duplicates are impossible — purchased items check themselves off.' },
        { question: 'Do you deliver locally?', answer: 'Yes — free within five miles on orders over $50, same day when ordered by noon.' },
      ]),
      cta('Planning a wedding or a move?', 'Start the registry or the kitchen consult with a message — we will take it from there.', 'Start here', '/contact'),
    ]),
    page('tpl-retail-contact', '/contact', 'Contact', 'Visit Juniper & Co. — 52 Willow Street, open every day.', [
      hero('Visit the shop', '52 Willow Street — the corner with the green awning. Street parking out front, bike rack by the door, dogs welcome and watered.', 'Contact', 'Shop online', '/shop', 'A charming home goods storefront with a green awning and planters on a friendly street'),
      contactForm('Message the shop'),
      richText('Hours', 'Monday–Saturday 10 a.m.–7 p.m. · Sunday 11 a.m.–5 p.m. Pickup orders are held for five days — life is busy, we get it.', 'The warm interior of a home goods shop in late afternoon light, shelves tidy and inviting'),
    ]),
  ],
};

export const portfolioTemplate: TemplateDefinition = {
  summary: getTemplateSummary('creative-portfolio')!,
  footerDescription: 'Studio Maren is a brand and web design practice for small companies with big standards — identities and websites designed slowly, built carefully, and measured by results.',
  contactEmail: 'studio@studiomaren.example',
  contactPhone: '(555) 014-4419',
  location: 'Working remotely with clients everywhere',
  seoKeywords: ['brand design', 'web design', 'portfolio', 'logo design', 'freelance designer'],
  pages: [
    page('tpl-portfolio-home', '/', 'Home', 'Studio Maren — brand identities and websites for small companies with big standards.', [
      hero('Design that earns its keep', 'Brand identities and websites for small companies with big standards — designed slowly, built carefully, measured by what they do for the business.', 'Studio Maren', 'Start a project', '/contact', 'A minimal designer studio desk with a laptop showing an elegant website design, sketches and color swatches arranged neatly', { text: 'See the work', href: '/work' }),
      gallery('Selected work', 'Brand identity and website design projects: a bakery identity with warm packaging, a law firm website with calm typography, a coffee brand with bold posters, and a boutique hotel site with editorial photography'),
      services('What the studio does', 'Two things, done completely — identity and website — so the brand and the site are born agreeing with each other.', [
        { title: 'Brand Identity', description: 'Logo suite, typography, color, voice, and the guidelines that keep it all consistent after we leave.', price: 'From $3,800', href: '/services', buttonText: 'Details' },
        { title: 'Website Design & Build', description: 'A site designed around your customers’ questions and built to load fast, read clearly, and be edited by you.', price: 'From $5,200', href: '/services', buttonText: 'Details' },
        { title: 'Identity + Website', description: 'The full engagement: brand first, site second, one coherent launch.', price: 'From $8,400', href: '/services', buttonText: 'Details' },
      ]),
      richText('Quiet design, loud results', 'Studio Maren’s work does not shout. It converts: the bakery whose online orders doubled, the law firm whose inquiries tripled, the hotel that stopped paying booking commissions on half its rooms. We take four projects a quarter so each one gets a designer’s full attention — and we publish our results because design that cannot show its effect is decoration.', 'A designer presenting brand concepts to a small business owner in a light-filled studio'),
      testimonial('“Maren rebuilt our identity and site in one engagement. Online orders doubled in the first quarter, and for the first time our packaging looks like our product tastes.”', '— Ines A., bakery owner, identity + website client'),
      cta('Four projects a quarter. One slot is open.', 'Project inquiries start with a short message and a thirty-minute call — no pitch deck, just a conversation about fit.', 'Start a project', '/contact'),
    ]),
    page('tpl-portfolio-work', '/work', 'Work', 'Selected Studio Maren projects — identities and websites with published results.', [
      hero('Selected work', 'Each project below lists what was delivered and what it did. If a client’s numbers are not here, it is because they asked us not to share them — the work still is.', 'Work', 'Start a project', '/contact', 'A gallery wall of framed brand design posters and website mockups in a minimal studio'),
      gallery('Recent projects', 'Portfolio pieces: bakery brand identity with packaging, law firm website screens, coffee brand posters, hotel website on a tablet, and a skincare brand’s minimal packaging'),
      services('Project notes', 'The short version of each story.', [
        { title: 'Crumb & Craft Bakery — Identity + Website', description: 'A warm identity and an ordering-first website. Online orders doubled in a quarter; the Saturday line now starts at the register instead of the case.', price: '2025' },
        { title: 'Hale & Whitfield Law — Website', description: 'Calm typography and plain-language practice pages. Qualified inquiries tripled; the partners finally update the site themselves.', price: '2025' },
        { title: 'Northline Coffee — Identity', description: 'A bold shelf presence for a roaster entering retail. Picked up by 40 stores in the first season.', price: '2024' },
        { title: 'The Foundry Hotel — Website', description: 'Editorial photography and a direct-booking path. Direct bookings rose from 22% to 51% of rooms.', price: '2024' },
      ]),
      cta('Want results like these in your case study?', 'That sentence is the brief. Tell us where your business wants to be.', 'Start a project', '/contact'),
    ]),
    page('tpl-portfolio-services', '/services', 'Services', 'Studio Maren services and process — identity, websites, and the combined engagement.', [
      hero('Services, scoped honestly', 'Every engagement has a fixed scope, a fixed fee, and a calendar date — agreed before work begins, in writing.', 'Services', 'Start a project', '/contact', 'Brand guidelines spread open on a studio table with typography specimens and color chips'),
      services('Engagements', 'Add a brand-guidelines training session for your team to any engagement at no charge.', [
        { title: 'Brand Identity', description: 'Strategy session, logo suite, type and color systems, voice, and a guidelines book your whole team can use.', price: 'From $3,800 · 4–5 weeks' },
        { title: 'Website Design & Build', description: 'Design, build, content guidance, and launch — on a platform you can edit yourself, with a recorded handover walkthrough.', price: 'From $5,200 · 5–7 weeks' },
        { title: 'Identity + Website', description: 'The combined engagement, sequenced so the site launches wearing the new brand from day one.', price: 'From $8,400 · 8–10 weeks' },
        { title: 'Design Day', description: 'One intensive day for a defined list: a landing page, a pitch deck, a packaging fix. Booked two weeks out.', price: '$950/day' },
      ]),
      features('The process', 'Four stages, no surprises — you always know what happens next and what it needs from you.', [
        { title: '1. Fit call', description: 'Thirty minutes. If we are not the right studio, we say so and suggest who is.' },
        { title: '2. Direction', description: 'Two creative directions, presented with reasoning. You choose; we refine together.' },
        { title: '3. Build', description: 'Design and build in weekly visible stages — you see progress every Friday, not a reveal at the end.' },
        { title: '4. Handover', description: 'Guidelines, files, and a recorded walkthrough. Thirty days of launch support included.' },
      ]),
      faq('Studio questions', [
        { question: 'Do you work with clients remotely?', answer: 'Almost entirely. Direction presentations and weekly stages run by video; the work travels better than we do.' },
        { question: 'What do you need from us?', answer: 'One decision-maker, honest answers about your customers, and feedback within three business days at each stage. We handle everything else.' },
        { question: 'Who owns the work?', answer: 'You do — full rights transfer on final payment, including source files. We retain only the right to show it in this portfolio.' },
      ]),
      cta('The next slot opens soon', 'Inquiries are answered within two business days, with a straight answer about fit and timing.', 'Start a project', '/contact'),
    ]),
    page('tpl-portfolio-about', '/about', 'About', 'About Maren — the designer behind Studio Maren.', [
      hero('One designer. Full attention.', 'Studio Maren is Maren Ellison — twelve years of brand and web design, previously at two agencies, now independent on purpose.', 'About', 'Start a project', '/contact', 'A designer working at a tidy studio desk with large windows, plants, and design books'),
      richText('Why independent', 'Agency work taught Maren the craft and the cost of hand-offs: the person who sold the project never built it, and the person who built it never met the client. Studio Maren removes the middle. You talk to the designer, the designer does the work, and the work is limited to four projects a quarter so attention never dilutes. Clients are small companies whose owners are close to their customers — the people design actually has to convince.', 'A designer sketching logo concepts in a notebook during a client video call'),
      stats('The practice', [
        { label: 'Years designing', value: '12' },
        { label: 'Projects a quarter, maximum', value: '4' },
        { label: 'Clients who return for a second project', value: '71%' },
        { label: 'Awards on the shelf', value: '0 — by choice' },
      ]),
      testimonial('“Working with Maren felt like gaining a partner who happened to be a world-class designer. Every Friday’s update was the highlight of our launch.”', '— Daniel H., hotel owner'),
      cta('Let’s see if we fit', 'The fit call is thirty minutes and genuinely about fit.', 'Book a fit call', '/contact'),
    ]),
    page('tpl-portfolio-contact', '/contact', 'Contact', 'Start a project with Studio Maren — inquiries answered within two business days.', [
      hero('Start a project', 'Tell us about the business, the goal, and the date you are working toward. You will get a reply within two business days — with a fit call link if the slot and the project line up.', 'Contact', 'Send an inquiry', '/contact', 'A minimal contact page aesthetic: a designer’s desk with a notebook open to a project inquiry checklist'),
      contactForm('Project inquiry'),
      booking('Prefer to talk first?', 'Fit calls run Tuesdays and Thursdays. Thirty minutes, video, no obligation in either direction.', 'Book a fit call'),
      richText('Currently booking', 'One project slot remains this quarter. The next opens at the start of next quarter — inquiries for it are welcome now, and the waitlist is honest about order.', 'A studio calendar on a wall with a small number of project blocks marked in color'),
    ]),
  ],
};
