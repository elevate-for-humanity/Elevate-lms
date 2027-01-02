import { getTemplateSummary } from '../template-catalog';
import {
  booking, contactForm, cta, faq, gallery, hero, page, pricing, richText, services, stats, testimonial,
  type TemplateDefinition,
} from './shared';

export const restaurantTemplate: TemplateDefinition = {
  summary: getTemplateSummary('restaurant-food')!,
  footerDescription: 'Ember & Oak Kitchen is a family-run, wood-fired restaurant — a short seasonal menu, a warm dining room, and reservations that take thirty seconds.',
  contactEmail: 'reserve@emberandoak.example',
  contactPhone: '(555) 014-5520',
  location: '317 Foundry Lane — dinner Tuesday to Sunday',
  seoKeywords: ['restaurant', 'wood-fired', 'seasonal menu', 'reservations', 'private events'],
  pages: [
    page('tpl-restaurant-home', '/', 'Home', 'Ember & Oak Kitchen — wood-fired plates, a short seasonal menu, and a dining room that feels like Sunday.', [
      hero('Dinner, the way it should taste', 'Wood-fired plates, a short seasonal menu, and a dining room that feels like Sunday at your grandmother’s — if she had a pizza oven.', 'Ember & Oak Kitchen', 'Reserve a table', '/book', 'A warm restaurant dining room at dusk, wood-fired oven glowing in the background, plates of rustic food on a wooden table', { text: 'See the menu', href: '/menu' }),
      services('From the wood fire', 'The menu changes with the market, but these are the plates people drive across town for.', [
        { title: 'Ember Flatbread', description: 'Blistered crust, smoked tomato, whipped ricotta, hot honey, and basil from the planter boxes.', price: '$16', href: '/menu', buttonText: 'Full menu' },
        { title: 'Oak-Smoked Short Rib', description: 'Twelve hours over oak, glazed in its own jus, with charred carrots and horseradish cream.', price: '$34', href: '/menu', buttonText: 'Full menu' },
        { title: 'Market Fish', description: 'Whatever the boat brought, grilled over embers with fennel, citrus, and brown butter.', price: 'Market price', href: '/menu', buttonText: 'Full menu' },
        { title: 'Burnt Honey Panna Cotta', description: 'The dessert that ends arguments about ordering dessert.', price: '$11', href: '/menu', buttonText: 'Full menu' },
      ]),
      richText('A short menu, done properly', 'Twelve dishes, not forty. We buy from eleven farms within fifty miles, bake our bread every afternoon, and let the wood oven — the heart of the kitchen since day one — decide what dinner tastes like. When an ingredient is gone, the dish is gone; that is what seasonal means.', 'A chef pulling a blistered flatbread from a glowing wood-fired oven with a long peel'),
      gallery('From the kitchen', 'Wood-fired cooking: flames in a brick oven, hands kneading dough, vibrant seasonal plates, and a candlelit dining room'),
      testimonial('“The short rib alone is worth the drive, but it is the room that brings us back — unhurried, warm, and somehow always glad we came.”', '— The Okafor family, Friday regulars'),
      cta('Friday fills by Wednesday', 'Reserve ahead for weekends — the oven seats forty-two and the regulars know it.', 'Reserve a table', '/book'),
    ]),
    page('tpl-restaurant-menu', '/menu', 'Menu', 'The Ember & Oak menu — seasonal, wood-fired, and short on purpose.', [
      hero('Tonight’s menu', 'Printed each afternoon after the market run. Prices include the bread service we refuse to charge for.', 'Menu', 'Reserve a table', '/book', 'A printed dinner menu on a rustic wooden table beside a glass of wine and warm bread'),
      pricing('To start', 'For the table, or not — we will not judge.', [
        { title: 'Ember Flatbread', price: '$16', description: 'Smoked tomato, whipped ricotta, hot honey, basil.' },
        { title: 'Charred Beets & Goat Cheese', price: '$13', description: 'Whipped goat cheese, pistachio, sherry vinegar.' },
        { title: 'Crispy Brussels Sprouts', price: '$12', description: 'Brown butter, lemon, pecorino.' },
        { title: 'Soup of the Day', price: '$9', description: 'Whatever the farm box suggested this morning.' },
      ]),
      pricing('From the fire', 'Cooked over oak embers in the order they should be eaten.', [
        { title: 'Oak-Smoked Short Rib', price: '$34', description: 'Twelve-hour smoke, charred carrots, horseradish cream.' },
        { title: 'Market Fish', price: 'Market', description: 'Grilled over embers, fennel, citrus, brown butter.' },
        { title: 'Half Chicken al Mattone', price: '$27', description: 'Brick-pressed, jus, grilled lemon, rosemary.' },
        { title: 'Wood-Oven Ratatouille', price: '$21', description: 'The vegetarian plate the carnivores steal from.' },
      ]),
      pricing('To finish', 'Save room. Seriously.', [
        { title: 'Burnt Honey Panna Cotta', price: '$11', description: 'Bee pollen, olive oil, sea salt.' },
        { title: 'Olive Oil Cake', price: '$10', description: 'Citrus, mascarpone, whatever fruit is ripe.' },
      ]),
      faq('Good to know', [
        { question: 'Do you handle allergies and dietary needs?', answer: 'Gladly. Half the menu is naturally gluten-free, the ratatouille anchors our vegetarian cooking, and the kitchen takes allergies seriously — tell us when you book and we will be ready.' },
        { question: 'Can we bring our own wine?', answer: 'Yes — corkage is $20, waived when you also buy a bottle from our list.' },
        { question: 'Do you host private events?', answer: 'The back room seats 24 for family-style dinners. See the reservations page or message us for menus and pricing.' },
      ]),
      cta('Hungry now?', 'The kitchen is open until 10 p.m. — reserve, or take your chances at the bar seats.', 'Reserve a table', '/book'),
    ]),
    page('tpl-restaurant-about', '/about', 'About', 'The family and the fire behind Ember & Oak.', [
      hero('Built around a wood oven and a long table', 'Ember & Oak is the restaurant our family always wished our town had: one oven, one room, and food that tastes like someone meant it.', 'About us', 'Reserve a table', '/book', 'A multigenerational family team standing proudly in their warm restaurant kitchen'),
      richText('From a food truck to Foundry Lane', 'We started in 2016 with a trailer, a portable oven, and a line that kept getting longer. In 2019 we signed the lease on a former foundry on Foundry Lane and built the dining room around a brick oven we laid by hand — it took four months and it has not gone cold since. The menu is still short, the bread still bakes at 4 p.m., and the owners are still on the floor every service.', 'Bricklayers building a wood-fired oven by hand inside a restaurant under renovation'),
      stats('Ember & Oak in numbers', [
        { label: 'Farms within 50 miles', value: '11' },
        { label: 'Seats', value: '42' },
        { label: 'Dishes on the menu', value: '12' },
        { label: 'Years the oven has burned', value: '7' },
      ]),
      testimonial('“You can taste that the people cooking actually eat here. It is the restaurant we bring every out-of-town guest to.”', '— Review roundup, City Eats magazine'),
      cta('Come sit at the long table', 'First time? Ask for the kitchen counter seats — dinner and a show.', 'Reserve a table', '/book'),
    ]),
    page('tpl-restaurant-book', '/book', 'Reservations', 'Reserve a table at Ember & Oak or plan a private event.', [
      hero('Reserve a table', 'Thirty seconds now beats forty minutes at the door. Parties of seven or more, and the back room, are arranged by message so we can plan the menu with you.', 'Reservations', 'Message us', '/contact', 'A set restaurant table with linen napkins and a small reserved sign in warm light'),
      booking('Book your evening', 'We hold tables for fifteen minutes past the reservation time. Running late? A quick call keeps your table yours.', 'Reserve through our contact page'),
      services('Private events', 'The back room, family-style.', [
        { title: 'The Back Room', description: 'Seats 24 around one long table, family-style menus from $45 per guest.', price: 'From $45/guest' },
        { title: 'Full Buyout', description: 'All 42 seats, the oven, and the room — for weddings and company dinners.', price: 'By consultation' },
        { title: 'Kitchen Counter', description: 'Four seats at the fire, chef’s choice menu, Thursday to Sunday.', price: '$85/guest' },
      ]),
      cta('Celebrating something?', 'Tell us the occasion when you book — dessert has a way of arriving with a candle in it.', 'Plan it with us', '/contact'),
    ]),
    page('tpl-restaurant-contact', '/contact', 'Contact', 'Find Ember & Oak — 317 Foundry Lane, dinner Tuesday to Sunday.', [
      hero('Find us', '317 Foundry Lane, in the old foundry district. Parking in the rear lot; the oven smell will guide you the last fifty feet.', 'Contact', 'Reserve a table', '/book', 'A welcoming restaurant storefront at dusk with warm light spilling from the windows'),
      contactForm('Message the restaurant'),
      richText('Hours', 'Tuesday–Sunday, 5 p.m.–10 p.m. (kitchen until 9:30). Closed Mondays — the oven rests, and so do we. Gift cards available at the host stand.', 'A chalkboard menu outside a restaurant door listing the week’s hours in friendly handwriting'),
    ]),
  ],
};

export const nonprofitTemplate: TemplateDefinition = {
  summary: getTemplateSummary('nonprofit-community')!,
  footerDescription: 'Rise Together Foundation is a neighborhood nonprofit connecting families with food, mentoring, and a hand up — and publishing exactly where every dollar goes.',
  contactEmail: 'hello@risetogether.example',
  contactPhone: '(555) 014-9040',
  location: 'Community Hub, 1200 Unity Avenue',
  seoKeywords: ['nonprofit', 'community programs', 'food pantry', 'mentoring', 'volunteer', 'donate'],
  pages: [
    page('tpl-nonprofit-home', '/', 'Home', 'Rise Together Foundation — food, mentoring, and a hand up for the families on our blocks.', [
      hero('Stronger blocks build stronger cities', 'We connect families on our blocks with food, mentoring, and a hand up — and we publish exactly where every dollar goes.', 'Rise Together Foundation', 'Donate today', '/give', 'Volunteers packing fresh food boxes together at a bright community center, smiling neighbors helping neighbors', { text: 'See our programs', href: '/programs' }),
      services('What we do', 'Three programs, one promise: neighbors helping neighbors, measured in outcomes we publish every quarter.', [
        { title: 'The Pantry', description: 'A choice-model food pantry where families shop with dignity — fresh produce, proteins, and staples, three days a week.', href: '/programs', buttonText: 'Learn more' },
        { title: 'Mentoring', description: 'Trained, background-checked mentors matched with local students for two school years of showing up.', href: '/programs', buttonText: 'Learn more' },
        { title: 'A Hand Up Fund', description: 'Small, fast grants — a car repair, a utility bill, a work uniform — that keep a hard month from becoming a hard year.', href: '/programs', buttonText: 'Learn more' },
      ]),
      stats('Last year, on these blocks', [
        { label: 'Families served at the Pantry', value: '2,340' },
        { label: 'Students with mentors', value: '186' },
        { label: 'Hand Up grants made', value: '412' },
        { label: 'Of every dollar to programs', value: '87¢' },
      ]),
      richText('Radically ordinary transparency', 'Our quarterly reports list every program’s cost, headcount, and outcome in plain language — including the programs that underperformed and what we changed. Donors are neighbors here, not an audience, and neighbors deserve the real numbers.', 'A community meeting where a nonprofit director shares a simple printed report with local families'),
      gallery('The work, up close', 'Community volunteers packing food boxes, mentors reading with students, and neighbors celebrating at a block event'),
      testimonial('“The Hand Up Fund paid for my transmission the week I started my new job. I donate every month now — I know exactly what it does.”', '— Denise W., grant recipient and monthly donor'),
      cta('Be the hand up for one family', 'A monthly gift of $25 keeps the Pantry’s produce shelf full for a family of four, every week.', 'Give monthly', '/give'),
    ]),
    page('tpl-nonprofit-programs', '/programs', 'Programs', 'Rise Together programs — the Pantry, Mentoring, and the Hand Up Fund.', [
      hero('Programs that publish their results', 'Every program states who it serves, what it costs, and what changed — updated quarterly, in plain language.', 'Our programs', 'Volunteer with us', '/contact', 'A mentor helping a student with homework at a bright community center table'),
      services('The Pantry', 'Choice-model food support, three days a week at the Community Hub.', [
        { title: 'Shop-With-Dignity Pantry', description: 'Families choose their own groceries — produce, proteins, dairy, and staples — during unhurried appointments.', price: 'Tue · Thu · Sat' },
        { title: 'Senior Delivery Route', description: 'Volunteer drivers deliver pantry boxes to homebound seniors every Friday.', price: 'Fridays' },
        { title: 'Holiday Table Program', description: 'Full holiday meals, delivered with the recipe cards, for 400 families each season.', price: 'Nov · Dec' },
      ]),
      services('Mentoring & the Hand Up Fund', 'Long-term people and short-term money, both aimed at stability.', [
        { title: 'School Mentoring', description: 'One mentor, one student, one hour a week, two school years — attendance and grades tracked with the schools’ permission.', price: 'School year' },
        { title: 'Workforce Mentoring', description: 'Adults preparing for work get a mentor who has done the job, plus help with applications and interviews.', price: 'Year-round' },
        { title: 'Hand Up Grants', description: 'Grants up to $750 for the specific bill standing between a family and stability. Decisions in five business days.', price: 'Up to $750' },
      ]),
      faq('Program questions', [
        { question: 'Who can use the Pantry?', answer: 'Any household in our service neighborhoods — no paperwork beyond a first-visit registration, no questions about status, ever.' },
        { question: 'How do I apply for a Hand Up grant?', answer: 'Message us or visit the Hub. A navigator helps with the short application, and decisions land within five business days.' },
        { question: 'How are mentors screened?', answer: 'Application, references, background check, and eight hours of training before any match — then monthly check-ins with our coordinator.' },
      ]),
      cta('Programs run on volunteers', 'Two hours a month is a mentoring hour, a delivery route, or a pantry shift. It counts more than you think.', 'Volunteer', '/contact'),
    ]),
    page('tpl-nonprofit-about', '/about', 'About', 'How Rise Together started and how it is governed.', [
      hero('Founded by the block, for the block', 'Rise Together began in 2018 when twelve neighbors pooled money to keep a family on the street from being evicted. The family stayed. The neighbors kept going.', 'About us', 'See the impact', '/programs', 'Neighbors gathered on a front porch planning a community fundraiser together'),
      richText('Governance you can read', 'Our board is majority residents of the neighborhoods we serve. Meeting minutes, audited financials, and quarterly program reports are public documents — ask and we will send them, or find summaries on this site. Eighty-seven cents of every dollar goes to programs; we publish the other thirteen too.', 'A diverse nonprofit board meeting around a table with printed financial reports'),
      stats('Since 2018', [
        { label: 'Total families served', value: '9,600+' },
        { label: 'Active volunteers', value: '240' },
        { label: 'Board seats held by residents', value: '7 of 11' },
        { label: 'Evictions prevented', value: '318' },
      ]),
      testimonial('“I have given to national charities for years. Rise Together is the first one that showed me the family, the receipt, and the result.”', '— Robert A., donor since 2019'),
      cta('Meet us at the Hub', 'Coffee with the director is every first Saturday, 10 a.m. — no agenda, no pitch. Just come and ask anything.', 'Plan a visit', '/contact'),
    ]),
    page('tpl-nonprofit-give', '/give', 'Ways to Give', 'Give to Rise Together — monthly gifts, one-time gifts, and time all move the same mission.', [
      hero('Every level does a specific thing', 'We price our giving levels in outcomes, not adjectives — so you know exactly what your gift becomes.', 'Ways to give', 'Volunteer instead', '/contact', 'A volunteer handing a box of fresh produce to a smiling family at a community pantry'),
      pricing('Monthly giving', 'Monthly donors are the floor everything stands on. Cancel anytime, obviously.', [
        { title: 'Neighbor', price: '$25/mo', description: 'Keeps one family’s produce shelf full, every week.' },
        { title: 'Block Captain', price: '$60/mo', description: 'Funds a student’s mentoring materials and activities for a full school year.' },
        { title: 'Cornerstone', price: '$150/mo', description: 'Covers two Hand Up grants a year — the car repair, the utility bill, the save.' },
      ]),
      pricing('One-time gifts', 'Directed gifts are honored to the program you choose.', [
        { title: 'Fill the Pantry', price: '$100', description: 'A full restock of staples for one pantry day.' },
        { title: 'One Hand Up Grant', price: '$750', description: 'The full average grant, start to finish.' },
        { title: 'Holiday Table', price: '$65', description: 'A complete holiday meal for one family.' },
      ]),
      faq('Giving questions', [
        { question: 'Is my gift tax-deductible?', answer: 'Yes — Rise Together Foundation is a registered 501(c)(3) nonprofit, and every gift receives a written acknowledgment for your records.' },
        { question: 'Can I give goods or time instead?', answer: 'Absolutely. The Pantry accepts food donations during open hours, and volunteers power everything we do — see the contact page to start.' },
        { question: 'Where do I see the results?', answer: 'Quarterly reports go to every donor and are summarized on our programs page — costs, headcounts, and outcomes, including the misses.' },
      ]),
      cta('Start with one family', 'Twenty-five dollars a month. One family’s produce, every week, all year.', 'Give monthly', '/contact'),
    ]),
    page('tpl-nonprofit-contact', '/contact', 'Contact', 'Visit Rise Together at the Community Hub, 1200 Unity Avenue.', [
      hero('Come by the Hub', '1200 Unity Avenue — pantry hours, program sign-ups, and a coffee pot that is always on. If you need help, start here; if you want to help, start here too.', 'Contact', 'Send a message', '/contact', 'A welcoming community center entrance with a colorful mural and neighbors chatting outside'),
      contactForm('Message Rise Together'),
      richText('Pantry hours', 'Tuesday and Thursday 10 a.m.–2 p.m. · Saturday 9 a.m.–1 p.m. Program navigators are available during all pantry hours, no appointment needed.', 'Volunteers organizing shelves of fresh produce inside a bright food pantry'),
    ]),
  ],
};
