import { getTemplateSummary } from '../template-catalog';
import {
  booking, contactForm, cta, faq, features, gallery, hero, page, pricing, richText, services, stats, testimonial,
  type TemplateDefinition,
} from './shared';

export const cleaningServiceTemplate: TemplateDefinition = {
  summary: getTemplateSummary('cleaning-service')!,
  footerDescription: 'BrightNest Cleaning Co. is a locally owned home-cleaning company serving busy households with recurring, deep, and move-out cleaning — flat-rate pricing and a happiness guarantee on every visit.',
  contactEmail: 'hello@brightnestcleaning.example',
  contactPhone: '(555) 014-2200',
  location: 'Serving the metro area within 25 miles',
  seoKeywords: ['house cleaning', 'maid service', 'deep cleaning', 'move-out cleaning', 'recurring cleaning'],
  pages: [
    page('tpl-cleaning-home', '/', 'Home', 'BrightNest Cleaning Co. — recurring, deep, and move-out home cleaning with flat-rate pricing and a happiness guarantee.', [
      hero('A spotless home, booked in minutes', 'Recurring, deep, and move-out cleaning by a vetted local team — flat-rate pricing, eco-friendly products, and a happiness guarantee on every visit.', 'BrightNest Cleaning Co.', 'Book a cleaning', '/contact', 'A bright, sunlit living room being cleaned by a professional cleaner in a tidy uniform, fresh flowers on the table, sparkling windows', { text: 'See pricing', href: '/pricing' }),
      services('Cleaning services for every kind of week', 'Pick the clean that fits your life. Every visit follows the same 60-point checklist, and every cleaner is background-checked, trained, and insured.', [
        { title: 'Recurring Home Cleaning', description: 'Weekly, biweekly, or monthly visits that keep kitchens, baths, floors, and dust under control — same cleaner whenever possible.', price: 'From $149/visit', href: '/pricing', buttonText: 'See pricing' },
        { title: 'Deep Cleaning', description: 'A top-to-bottom reset: inside appliances, baseboards, grout, ceiling fans, and all the places a regular clean never reaches.', price: 'From $249', href: '/pricing', buttonText: 'See pricing' },
        { title: 'Move-In / Move-Out Cleaning', description: 'Empty-home cleaning that gets deposits back and new keys handed over with confidence. Landlord and realtor checklists welcome.', price: 'From $329', href: '/pricing', buttonText: 'See pricing' },
        { title: 'Kitchen & Bath Detailing', description: 'A focused session on the two hardest rooms — degreased, descaled, and sanitized, including inside the microwave and oven.', price: 'From $119', href: '/pricing', buttonText: 'See pricing' },
      ]),
      features('How booking works', 'Three steps between you and a cleaner home.', [
        { title: '1. Get your flat rate', description: 'Tell us your home size and what you need. You get one flat price before we arrive — no hourly meters, no surprises.' },
        { title: '2. We clean, you relax', description: 'Your cleaner arrives with all supplies and eco-friendly products, works the checklist, and locks up when done.' },
        { title: '3. Love it or we return', description: 'If anything misses the mark, tell us within 24 hours and we come back and re-clean it free.' },
      ]),
      richText('The checklist behind the shine', 'Every BrightNest visit works from the same written 60-point checklist, room by room — so a Tuesday clean in March is the same clean you got in January. Cleaners photograph the finished rooms before they leave, and your visit notes travel with your account, so pet quirks, gate codes, and the good mop stay known.', 'A professional cleaner wiping a marble kitchen counter with a checklist clipboard nearby, bright natural light, organized supplies caddy', { text: 'Meet the team', href: '/about' }),
      stats('BrightNest by the numbers', [
        { label: 'Homes cleaned', value: '4,800+' },
        { label: 'Average rating', value: '4.9 / 5' },
        { label: 'Cleaners background-checked', value: '100%' },
        { label: 'Re-cleans needed', value: 'Under 2%' },
      ]),
      testimonial('“Biweekly BrightNest visits are the best money we spend. The same cleaner, the same checklist, and I have never once come home to a corner cut.”', '— Dana W., biweekly customer since 2023'),
      gallery('Recent BrightNest cleans', 'Bright, freshly cleaned homes: gleaming kitchens, spa-like bathrooms, tidy living rooms, and made beds with crisp linens'),
      cta('Ready for a home that resets itself?', 'Book your first clean today and get 20% off a deep clean when you start a recurring plan.', 'Book a cleaning', '/contact'),
    ]),
    page('tpl-cleaning-services', '/services', 'Services', 'Every BrightNest cleaning service, what it includes, and what it costs.', [
      hero('Every clean, spelled out', 'No vague “standard clean.” Each service lists exactly what is done, room by room, before you book it.', 'Our services', 'Book a cleaning', '/contact', 'A cleaner polishing a stainless steel kitchen sink until it shines, bright daylight'),
      services('What we clean', 'Add extras like inside-fridge, inside-oven, interior windows, and laundry when you book — priced up front, never on the day.', [
        { title: 'Standard Clean', description: 'Kitchens and baths sanitized, all floors vacuumed and mopped, dusting, mirrors, trash out, beds made.', price: 'From $149' },
        { title: 'Deep Clean', description: 'Everything in a standard clean plus baseboards, vents, ceiling fans, inside appliances, and grout scrubbing.', price: 'From $249' },
        { title: 'Move-Out Clean', description: 'Empty-home detail for renters and sellers: inside every cabinet and drawer, appliances, and walls spot-cleaned.', price: 'From $329' },
        { title: 'Recurring Plans', description: 'Weekly, biweekly, or monthly standard cleans at plan pricing, with the same cleaner and priority scheduling.', price: 'Save 15–25%' },
      ]),
      richText('Products that are safe around kids and pets', 'We clean with plant-based, low-scent products that cut grease without leaving residue or fumes. Prefer your own products? Leave them out and we will use them — your home, your rules.', 'Eco-friendly cleaning products in glass bottles arranged neatly on a kitchen counter beside a folded microfiber cloth'),
      faq('Cleaning questions, answered', [
        { question: 'Do I need to be home?', answer: 'No. Most customers give us a key, code, or garage access. Every cleaner is background-checked and bonded, and you get a notification when we arrive and leave.' },
        { question: 'What if something is missed?', answer: 'Tell us within 24 hours and we return and re-clean the area free — that is the happiness guarantee, in writing, on every visit.' },
        { question: 'How does flat-rate pricing work?', answer: 'You pay for the home and the service, not the hour. Your price is quoted before booking and does not change because a room took longer.' },
      ]),
      cta('Get your flat rate in two minutes', 'Tell us about your home and we will quote the exact price — no walkthrough required for homes under 3,500 sq ft.', 'Get my price', '/contact'),
    ]),
    page('tpl-cleaning-about', '/about', 'About', 'Why BrightNest exists and who does the cleaning.', [
      hero('Cleaning done like it matters — because it does', 'BrightNest started with one cleaner, one hatchback of supplies, and a simple rule: clean every home like someone you love lives there.', 'About BrightNest', 'Book a cleaning', '/contact', 'A smiling professional cleaning team standing together in a bright home, uniforms and supply caddies, warm and trustworthy'),
      richText('From one hatchback to 4,800 homes', 'Founder Maya Bright began cleaning homes on weekends while working a front-desk job. Referrals outgrew her calendar in a single summer, and BrightNest became a real company: W-2 cleaners (never day labor), paid training, and a checklist culture that treats consistency as the whole product. Today a team of 18 cleaners serves the metro area — and Maya still inspects first cleans herself.', 'The founder of a cleaning company reviewing a room-by-room checklist with a new cleaner in a bright home'),
      stats('The BrightNest standard', [
        { label: 'Cleaners on staff', value: '18' },
        { label: 'Training hours per cleaner', value: '40+' },
        { label: 'Homes on recurring plans', value: '620' },
        { label: 'Years in business', value: '6' },
      ]),
      testimonial('“They found my daughter’s lost earring under a dresser and left it on a note. That is the kind of company this is.”', '— Priya S., monthly customer'),
      cta('Let us earn a spot on your calendar', 'First cleans are 20% off this month. Flat rate, no contract, cancel anytime.', 'Book a cleaning', '/contact'),
    ]),
    page('tpl-cleaning-pricing', '/pricing', 'Pricing', 'Flat-rate BrightNest pricing — quoted before we arrive, never by the hour.', [
      hero('Flat rates. No hourly meters.', 'Your price is set by your home and the service you choose, quoted before booking and honored on the day — even if the work takes longer.', 'Pricing', 'Get my flat rate', '/contact', 'A tidy price list and a sparkling clean kitchen in soft morning light'),
      pricing('Our most-booked cleans', 'Prices shown for a typical 3-bedroom, 2-bath home. Your exact quote is confirmed before you book.', [
        { title: 'Standard Clean', price: '$149', description: 'Per visit on a recurring plan ($179 one-time). Kitchens, baths, floors, dusting, beds made.' },
        { title: 'Deep Clean', price: '$249', description: 'The full reset — appliances, baseboards, grout, vents, and fans included.' },
        { title: 'Move-Out Clean', price: '$329', description: 'Empty-home detail that gets deposits back. Cabinets, drawers, and appliances inside and out.' },
        { title: 'Kitchen & Bath Detail', price: '$119', description: 'A focused two-room session: degreased, descaled, sanitized.' },
      ]),
      faq('Pricing questions', [
        { question: 'Are there contracts?', answer: 'No. Recurring plans run visit to visit — pause, skip, or cancel from your account anytime.' },
        { question: 'What counts as an extra?', answer: 'Inside-fridge ($35), inside-oven ($35), interior windows ($49), and laundry ($25/load) are priced when you book, never added on the day.' },
        { question: 'Do you bring supplies?', answer: 'Yes — all products and equipment are included in every price.' },
      ]),
      cta('Your exact price is two minutes away', 'Answer five questions about your home and get a flat rate you can book on the spot.', 'Get my price', '/contact'),
    ]),
    page('tpl-cleaning-contact', '/contact', 'Contact', 'Book a cleaning or ask BrightNest anything.', [
      hero('Let’s talk about your home', 'Tell us the size of your home and the clean you have in mind — we reply with a flat rate within one business hour.', 'Contact', 'Send a message', '/contact', 'A friendly cleaner answering the phone at a bright office desk with a schedule on screen'),
      contactForm('Request your flat rate'),
      richText('Prefer to talk?', 'Call (555) 014-2200, Monday–Saturday, 8 a.m.–6 p.m. We serve the metro area within 25 miles and confirm every booking by text the day before.', 'A bright, welcoming small office with a plant, a desk, and a wall calendar showing a cleaning schedule'),
    ]),
  ],
};

export const hvacTemplate: TemplateDefinition = {
  summary: getTemplateSummary('hvac-home-services')!,
  footerDescription: 'Comfort Air Heating & Cooling is a licensed, insured local HVAC company — same-day repairs, honest flat-rate quotes, and maintenance plans that keep small problems small.',
  contactEmail: 'service@comfortair.example',
  contactPhone: '(555) 014-7300',
  location: 'Serving the metro area, 7 days a week',
  seoKeywords: ['HVAC repair', 'furnace repair', 'AC repair', 'heating and cooling', 'HVAC maintenance plan'],
  pages: [
    page('tpl-hvac-home', '/', 'Home', 'Comfort Air Heating & Cooling — same-day HVAC repair, installation, and maintenance plans with flat-rate quotes.', [
      hero('No heat? No cool? We answer fast.', 'Same-day repairs, honest flat-rate quotes, and maintenance plans that keep small problems small — from a licensed local crew that shows up when promised.', 'Comfort Air Heating & Cooling', 'Request service', '/contact', 'An HVAC technician in a clean uniform checking a modern furnace in a tidy home utility room, gauges and tools laid out neatly', { text: 'See maintenance plans', href: '/pricing' }),
      services('Heating & cooling services', 'Every repair starts with a full diagnostic and a flat-rate quote before any work begins. No hourly billing, no parts markups you cannot see.', [
        { title: 'AC Repair', description: 'Compressors, capacitors, refrigerant, and airflow problems diagnosed same-day. Most repairs finished on the first visit.', price: 'Diagnostic $89', href: '/services', buttonText: 'Learn more' },
        { title: 'Furnace Repair & Replacement', description: 'Gas and electric furnaces repaired or replaced with right-sized equipment and a written efficiency estimate.', price: 'Diagnostic $89', href: '/services', buttonText: 'Learn more' },
        { title: 'Maintenance Plans', description: 'Two tune-ups a year, priority scheduling, and 15% off repairs — the cheapest way to never have a breakdown season.', price: 'From $189/yr', href: '/pricing', buttonText: 'See plans' },
        { title: 'Indoor Air Quality', description: 'Whole-home filtration, humidifiers, and duct cleaning that make the air inside feel like the air outside.', price: 'Free assessment', href: '/services', buttonText: 'Learn more' },
      ]),
      features('Why homeowners call Comfort Air first', 'The basics, done like they are the whole business — because to us, they are.', [
        { title: 'Same-day, 7 days', description: 'Calls before noon get a same-day visit, seven days a week, with a two-hour arrival window we actually keep.' },
        { title: 'Flat-rate quotes', description: 'You approve the full price before work starts. If the job takes longer, that is our problem, not your invoice’s.' },
        { title: 'Licensed & insured', description: 'Licensed technicians, background-checked, in marked vans with shoe covers and drop cloths in hand.' },
      ]),
      stats('Comfort Air by the numbers', [
        { label: 'Systems serviced', value: '12,000+' },
        { label: 'Average response', value: 'Under 4 hrs' },
        { label: 'Plan members', value: '1,900' },
        { label: 'Rating', value: '4.9 / 5' },
      ]),
      testimonial('“Furnace died at 6 a.m. on the coldest day of the year. Comfort Air had heat back by lunch, at the exact price they quoted on the phone.”', '— Marcus T., plan member'),
      gallery('Recent Comfort Air work', 'HVAC technicians installing a new high-efficiency furnace, servicing an outdoor condenser unit, and checking ductwork in clean residential spaces'),
      cta('Heat or air out? Do not wait it out.', 'Same-day service windows are open. Request service now and we will confirm your arrival window by text within 30 minutes.', 'Request service', '/contact'),
    ]),
    page('tpl-hvac-services', '/services', 'Services', 'Repairs, replacements, and air quality services from Comfort Air.', [
      hero('Repairs done right, priced up front', 'A $89 diagnostic that actually diagnoses: full system testing, photos of anything we find, and a flat-rate quote in writing before we touch a wrench.', 'Our services', 'Request service', '/contact', 'An HVAC technician testing a circuit board with a multimeter inside an open furnace panel'),
      services('What we do', 'Every service call ends with a written health report on your whole system — not just the part that broke.', [
        { title: 'AC Repair', description: 'Cooling restored fast: electrical, refrigerant, and airflow faults found with gauges, not guesses.', price: 'Diagnostic $89' },
        { title: 'Furnace Repair', description: 'Ignition, blower, and heat-exchanger problems repaired safely, with carbon-monoxide testing on every visit.', price: 'Diagnostic $89' },
        { title: 'System Replacement', description: 'Right-sized new systems with load calculations, permit handling, and old-equipment haul-away included.', price: 'Free in-home quote' },
        { title: 'Duct Cleaning & Sealing', description: 'Camera-inspected duct cleaning and leak sealing that can cut wasted air by up to a third.', price: 'From $349' },
        { title: 'Smart Thermostats', description: 'Installed and configured for you — schedules, phone control, and energy reports set up before we leave.', price: 'From $249 installed' },
        { title: 'Emergency Service', description: 'No-heat and no-cool emergencies jump the line, nights and weekends, at the same flat rates.', price: 'No after-hours fee for members' },
      ]),
      richText('The health report you keep', 'After every visit you get a one-page health report: what we tested, what we found, what it costs to fix now, and what can safely wait. Keep it — it is your system’s medical chart, and it makes the next decision an informed one instead of a panicked one.', 'A technician showing a homeowner a tablet with a clear HVAC system health report at the kitchen table'),
      faq('Service questions', [
        { question: 'How fast can you get here?', answer: 'Calls before noon are same-day, seven days a week. Emergencies — no heat below freezing, no cooling above 90° — are prioritized immediately.' },
        { question: 'Do you charge by the hour?', answer: 'Never. You approve a flat price for the repair before work begins, and that price does not change if the job runs long.' },
        { question: 'Is the diagnostic fee extra?', answer: 'The $89 diagnostic is credited toward the repair when you approve the work the same day.' },
      ]),
      cta('Get the diagnosis, keep the report', 'Book a diagnostic today and know exactly where your system stands.', 'Request service', '/contact'),
    ]),
    page('tpl-hvac-about', '/about', 'About', 'The local crew behind Comfort Air Heating & Cooling.', [
      hero('A local crew that treats your home like a reference', 'Comfort Air is family-owned and operated. We grow by referral, which means every visit is an audition for your neighbor’s business too.', 'About Comfort Air', 'Request service', '/contact', 'A friendly HVAC team in matching uniforms standing in front of a service van at sunrise, confident and professional'),
      richText('Started in a garage, run on referrals', 'Comfort Air began in 2011 with one van and a stubborn belief: homeowners would rather hear the truth about a $200 part than be sold a $9,000 system. Fourteen years later we run nine vans, employ 22 licensed technicians, and still read every review out loud at the Monday meeting — the good ones and the other kind.', 'The founder of an HVAC company teaching a young technician how to braze copper pipe in a workshop'),
      stats('Our record', [
        { label: 'Years in business', value: '14' },
        { label: 'Licensed technicians', value: '22' },
        { label: 'Referral share of new work', value: '61%' },
        { label: 'Repairs done on first visit', value: '92%' },
      ]),
      testimonial('“They told me my 12-year-old furnace had five good years left and sold me a $180 part instead of a new system. When it finally goes, guess who I am calling.”', '— Elaine R., customer since 2016'),
      cta('Meet your new HVAC company', 'Join the maintenance plan and your first tune-up is half price.', 'See the plans', '/pricing'),
    ]),
    page('tpl-hvac-pricing', '/pricing', 'Plans & Pricing', 'Comfort Air maintenance plans and honest repair pricing.', [
      hero('Maintenance plans that pay for themselves', 'Two tune-ups a year, priority scheduling when it matters, and 15% off every repair — priced so the math is obvious.', 'Plans & pricing', 'Join the plan', '/contact', 'A technician performing a seasonal tune-up on an outdoor air conditioning unit with a checklist in hand'),
      pricing('Choose your coverage', 'Every plan includes both annual tune-ups, a whole-system health report, and no after-hours fees.', [
        { title: 'Essential Plan', price: '$189/yr', description: 'One system. Two tune-ups a year, priority scheduling, 10% off repairs.' },
        { title: 'Comfort Plan', price: '$289/yr', description: 'Our most popular. Two systems, 15% off repairs, free diagnostics, and a $500 credit toward replacement.' },
        { title: 'Whole-Home Plan', price: '$429/yr', description: 'Up to four systems, 20% off repairs, annual duct inspection, and thermostat batteries and filters included.' },
      ]),
      faq('Plan questions', [
        { question: 'What happens at a tune-up?', answer: 'A 40-point inspection and service: coils cleaned, refrigerant checked, electrical tested, safety controls verified, and a written health report left with you.' },
        { question: 'Can I cancel?', answer: 'Anytime. Unused tune-ups are refunded pro-rata — no retention script, no fee.' },
        { question: 'Does the plan cover repairs?', answer: 'Plans discount repairs (10–20% by tier) and include priority scheduling and waived after-hours fees. Parts and labor are quoted flat before work begins.' },
      ]),
      cta('Never have a breakdown season again', 'Join today and your first tune-up is booked within the week.', 'Join the plan', '/contact'),
    ]),
    page('tpl-hvac-contact', '/contact', 'Contact', 'Request service from Comfort Air — we confirm within 30 minutes during service hours.', [
      hero('Tell us what your system is doing', 'No heat, no cool, strange noises, or a bill that makes no sense — describe it and we will confirm your window by text within 30 minutes, 7 a.m.–9 p.m. daily.', 'Contact', 'Send request', '/contact', 'A dispatcher at a tidy desk with a headset, scheduling board glowing on the screen behind her'),
      contactForm('Request service'),
      richText('Emergencies', 'No heat with freezing temperatures, or no cooling in extreme heat? Call (555) 014-7300 — plan members and emergencies jump the line, nights and weekends included.', 'A service van driving through a quiet neighborhood at dawn with its lights on, ready for the first call of the day'),
    ]),
  ],
};
