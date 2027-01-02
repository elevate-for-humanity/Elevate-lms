import { getTemplateSummary } from '../template-catalog';
import {
  booking, contactForm, cta, faq, features, gallery, hero, page, richText, services, stats, testimonial,
  type TemplateDefinition,
} from './shared';

export const barberShopTemplate: TemplateDefinition = {
  summary: getTemplateSummary('barber-shop')!,
  footerDescription: 'Sharp Line Barbers is a neighborhood barbershop for precision cuts, skin fades, and hot-towel shaves — walk-ins welcome, appointments preferred, and every chair time honored.',
  contactEmail: 'book@sharplinebarbers.example',
  contactPhone: '(555) 014-8810',
  location: '214 Main Street — open Tuesday to Saturday',
  seoKeywords: ['barbershop', 'haircut', 'skin fade', 'beard trim', 'hot towel shave'],
  pages: [
    page('tpl-barber-home', '/', 'Home', 'Sharp Line Barbers — precision cuts, skin fades, and hot-towel shaves. Book a chair in thirty seconds.', [
      hero('Look sharp. Book in thirty seconds.', 'Precision cuts, skin fades, and hot-towel shaves from barbers who know your name by the second visit. Walk-ins welcome, appointments preferred.', 'Sharp Line Barbers', 'Book a chair', '/book', 'A stylish barbershop interior with leather chairs, warm wood, and a barber giving a client a precision haircut', { text: 'See services & prices', href: '/services' }),
      services('The menu', 'Every service includes a consultation, a finish with product, and a neck shave. No upsells at the chair — the price on the board is the price at the till.', [
        { title: 'Signature Haircut', description: 'Consultation, precision cut, wash, style, and a hot-lather neck shave to finish.', price: '$35 · 45 min', href: '/book', buttonText: 'Book' },
        { title: 'Skin Fade', description: 'Zero-blend fades, razor-finished edges, and a lineup that stays sharp for weeks.', price: '$38 · 50 min', href: '/book', buttonText: 'Book' },
        { title: 'Beard Trim & Shape', description: 'Shaped, lined, and conditioned with hot towels and beard oil.', price: '$20 · 25 min', href: '/book', buttonText: 'Book' },
        { title: 'Hot Towel Shave', description: 'The full ritual: hot towels, pre-shave oil, two passes, cold towel finish.', price: '$30 · 40 min', href: '/book', buttonText: 'Book' },
      ]),
      features('The Sharp Line standard', 'A barbershop run like a reservation, not a raffle.', [
        { title: 'On time, every time', description: 'Your chair is ready when your appointment says it is. Running late? Your barber texts you before you leave the house.' },
        { title: 'Barbers, not booths', description: 'Every barber is licensed, shop-trained for six months, and cutting under their own name — pick your barber when you book.' },
        { title: 'Kids welcome', description: 'First-haircut certificates, booster seats, and patience. Saturday mornings are family hours.' },
      ]),
      gallery('Inside the shop', 'A classic barbershop: leather and chrome chairs, a wall of clippers, barbers at work, and clients leaving with sharp fades'),
      testimonial('“Booked at lunch, in the chair at five, out by five-forty with the best fade I have had in this city. This is my shop now.”', '— Jordan M., regular since 2022'),
      cta('Your chair is waiting', 'Same-week appointments are open now. Book online in thirty seconds — no account, no card held.', 'Book a chair', '/book'),
    ]),
    page('tpl-barber-services', '/services', 'Services', 'Every Sharp Line service with its price and chair time.', [
      hero('Services & prices', 'The full board. Every price includes the consultation and the finish — the number you see is the number you pay.', 'Services', 'Book a chair', '/book', 'A barber’s price board on a shop wall beside framed vintage barber tools'),
      services('Cuts', 'Add a beard trim to any cut for $12.', [
        { title: 'Signature Haircut', description: 'Any style, consultation included, finished with product and a neck shave.', price: '$35 · 45 min' },
        { title: 'Skin Fade', description: 'High, mid, or low — blended to the skin and razor-finished.', price: '$38 · 50 min' },
        { title: 'Buzz Cut', description: 'One length all over, edges cleaned, neck shaved.', price: '$22 · 25 min' },
        { title: 'Kids Cut (12 & under)', description: 'Patient, unhurried, with a first-cut certificate for the little ones.', price: '$25 · 35 min' },
      ]),
      services('Beards & shaves', 'Hot towels on everything.', [
        { title: 'Beard Trim & Shape', description: 'Length, shape, lines, and conditioning.', price: '$20 · 25 min' },
        { title: 'Hot Towel Shave', description: 'The traditional straight-razor ritual.', price: '$30 · 40 min' },
        { title: 'The Full Works', description: 'Signature cut, beard trim, and hot towel finish — walk out a new man.', price: '$65 · 90 min' },
      ]),
      faq('Shop questions', [
        { question: 'Do you take walk-ins?', answer: 'Yes, when a chair is free — but booked clients are seated first, and Saturdays usually book out by Thursday.' },
        { question: 'Can I choose my barber?', answer: 'Always. Every service lists the barbers who offer it, and regulars usually stick with one.' },
        { question: 'What if I am running late?', answer: 'We hold your chair for ten minutes. After that we will fit you into the next opening the same day whenever we can.' },
      ]),
      cta('Pick your barber, pick your time', 'Booking takes thirty seconds and holds your chair — no card required.', 'Book a chair', '/book'),
    ]),
    page('tpl-barber-about', '/about', 'About', 'How Sharp Line Barbers became the neighborhood’s shop.', [
      hero('A neighborhood shop with a short memory for trends and a long one for names', 'Sharp Line opened in 2015 with two chairs and a belief: a barbershop should run on time, cut clean, and remember how you take your coffee.', 'About the shop', 'Book a chair', '/book', 'Two barbers laughing with a long-time client in a warm, wood-paneled barbershop'),
      richText('Two chairs, then four, then six', 'Master barber Darnell Reed opened Sharp Line after a decade renting chairs in other people’s shops — shops where appointments were suggestions and regulars were numbers. He built the opposite: booked chairs honored to the minute, prices on the wall, and every barber cutting under their own name so reputation stays personal. The shop now runs six chairs and a Saturday family hour, and Darnell still takes the first chair by the window.', 'A master barber mentoring a young apprentice, demonstrating a razor finish on a client'),
      stats('The shop in numbers', [
        { label: 'Chairs', value: '6' },
        { label: 'Cuts given', value: '48,000+' },
        { label: 'Clients who rebook', value: '8 in 10' },
        { label: 'Years on Main Street', value: '10' },
      ]),
      testimonial('“Three generations of my family get cut here. My grandfather will not let anyone else touch his hair, and honestly, neither will I.”', '— The Alvarez family, clients since 2016'),
      cta('Become a regular', 'First visit? Mention this page and the beard trim is on us with any cut.', 'Book a chair', '/book'),
    ]),
    page('tpl-barber-book', '/book', 'Book a Chair', 'Book your Sharp Line appointment — thirty seconds, no card held.', [
      hero('Book a chair', 'Choose your service and barber, pick a time, and we will text a confirmation with your barber’s name. Running late happens — your chair is held for ten minutes.', 'Booking', 'Start booking', '/contact', 'A client booking a barber appointment on his phone while sitting in a barbershop waiting area'),
      booking('Appointments, honored to the minute', 'Booking is confirmed instantly by text. Need a specific barber or a group booking for a wedding party? Tell us in the message and we will arrange the chairs together.', 'Book through our contact page'),
      services('Most-booked this week', 'The services regulars rebook before they leave the shop.', [
        { title: 'Skin Fade', description: 'Our signature — blended to the skin, razor-finished.', price: '$38 · 50 min' },
        { title: 'The Full Works', description: 'Cut, beard, hot towel. The Saturday reset.', price: '$65 · 90 min' },
        { title: 'Kids Cut', description: 'Saturday family hours, 9 a.m.–noon.', price: '$25 · 35 min' },
      ]),
      cta('Prefer to call?', 'Ring the shop at (555) 014-8810, Tuesday–Saturday, and we will book you in.', 'Call or message us', '/contact'),
    ]),
    page('tpl-barber-contact', '/contact', 'Contact', 'Find Sharp Line Barbers — 214 Main Street, open Tuesday to Saturday.', [
      hero('Find the shop', '214 Main Street, two doors down from the bakery. Street parking out front, and the chair by the window is Darnell’s — say hello.', 'Contact', 'Book a chair', '/book', 'A barbershop storefront with a striped pole and a welcoming open sign on a lively main street'),
      contactForm('Message the shop'),
      richText('Hours', 'Tuesday–Friday 9 a.m.–7 p.m. · Saturday 9 a.m.–5 p.m. · Closed Sunday and Monday, because barbers need weekends too. Wedding parties and group bookings: message us a week ahead.', 'A chalkboard outside a barbershop listing opening hours in neat handwriting'),
    ]),
  ],
};

export const salonSpaTemplate: TemplateDefinition = {
  summary: getTemplateSummary('beauty-salon-spa')!,
  footerDescription: 'Velvet Rose Salon & Spa is a calm, light-filled studio for hair, skin, and nail care — senior stylists, honest pricing, and appointments that start on time.',
  contactEmail: 'hello@velvetrose.example',
  contactPhone: '(555) 014-3360',
  location: '88 Garden Row — open Tuesday to Saturday',
  seoKeywords: ['hair salon', 'day spa', 'balayage', 'facials', 'manicure', 'esthetician'],
  pages: [
    page('tpl-salon-home', '/', 'Home', 'Velvet Rose Salon & Spa — hair, skin, and nail care in a calm, light-filled studio.', [
      hero('Leave lighter than you came in', 'Hair, skin, and nail care in a calm, light-filled studio — senior stylists, honest pricing, and appointments that start on time.', 'Velvet Rose Salon & Spa', 'Book a visit', '/book', 'An elegant salon interior with soft natural light, blush and cream tones, a stylist finishing a client’s glossy hair', { text: 'Explore services', href: '/services' }),
      services('Signature services', 'Every appointment begins with a consultation and ends with a styling lesson, so your hair behaves at home too.', [
        { title: 'Cut & Style', description: 'A consultation-led cut with a wash, scalp massage, and a finish styled to your real life.', price: 'From $85', href: '/book', buttonText: 'Book' },
        { title: 'Balayage & Color', description: 'Dimensional, low-maintenance color painted by certified colorists — consultation and toner included.', price: 'From $210', href: '/book', buttonText: 'Book' },
        { title: 'Signature Facial', description: 'Sixty minutes of deep cleansing, gentle exfoliation, and massage, customized to your skin that day.', price: '$120', href: '/book', buttonText: 'Book' },
        { title: 'Manicure & Pedicure', description: 'Unhurried nail care with cuticle work, massage, and polish that lasts — gel and classic finishes.', price: 'From $55', href: '/book', buttonText: 'Book' },
      ]),
      richText('Calm is a service too', 'Velvet Rose was designed the way we want an appointment to feel: soft light, quiet music, tea that arrives without asking, and stylists who explain what they are doing and why. No double-booking, no rushing, no chair-hopping — your stylist is yours for the whole visit.', 'A serene spa treatment room with soft linens, warm towels, and a tray of herbal tea'),
      gallery('Inside Velvet Rose', 'An elegant salon and spa: styling stations in soft light, a tranquil treatment room, detailed nail work, and flowing finished hair'),
      testimonial('“It is the only appointment I never dread. My color has never looked better, and I leave calmer than I arrived — every single time.”', '— Hannah L., client since 2021'),
      cta('Your chair is kept quiet for you', 'New guests receive a complimentary consultation and a take-home care plan with any color service.', 'Book a visit', '/book'),
    ]),
    page('tpl-salon-services', '/services', 'Services', 'The Velvet Rose service menu — hair, skin, and nails with honest pricing.', [
      hero('The service menu', 'Prices are starting points confirmed at your consultation — before anything begins, never after.', 'Services', 'Book a visit', '/book', 'A beautifully printed salon service menu on a marble counter beside fresh roses'),
      services('Hair', 'All color services include a consultation, toner, and a styling finish.', [
        { title: 'Cut & Style', description: 'Consultation, wash, scalp massage, precision cut, and finish.', price: 'From $85' },
        { title: 'Balayage', description: 'Hand-painted dimension that grows out softly for months.', price: 'From $210' },
        { title: 'Full Color', description: 'Root-to-tip color with gloss and finish.', price: 'From $160' },
        { title: 'Blowout & Styling', description: 'For events, photos, and Fridays that deserve it.', price: 'From $55' },
      ]),
      services('Skin & nails', 'Treatment rooms are private, quiet, and warmed.', [
        { title: 'Signature Facial', description: 'Sixty minutes, customized to your skin that day.', price: '$120' },
        { title: 'Express Glow Facial', description: 'Thirty minutes to bright, calm, makeup-optional skin.', price: '$70' },
        { title: 'Gel Manicure', description: 'Cuticle care, shaping, massage, and gel polish.', price: '$55' },
        { title: 'Spa Pedicure', description: 'Soak, exfoliation, massage, and polish.', price: '$75' },
      ]),
      faq('Salon questions', [
        { question: 'How do color prices work?', answer: 'Color is quoted at a free consultation based on hair length, density, and the result you want. The quote is honored — no surprises at the till.' },
        { question: 'What products do you use?', answer: 'A professional, cruelty-free color line and clean retail care. Your stylist writes down exactly what was used on your take-home card.' },
        { question: 'What is your cancellation policy?', answer: 'Life happens: cancel or move up to 24 hours ahead at no charge. Inside 24 hours we ask for 50% of the service, waived for illness.' },
      ]),
      cta('Not sure what your hair needs?', 'Book a complimentary consultation — fifteen minutes, honest advice, no obligation to book the service.', 'Book a consultation', '/book'),
    ]),
    page('tpl-salon-about', '/about', 'About', 'The stylists and the philosophy behind Velvet Rose.', [
      hero('Beauty, practiced slowly', 'Velvet Rose was founded by two senior stylists who wanted the thing big salons kept scheduling away: time. Time to consult, time to craft, time for a guest to simply exhale.', 'About Velvet Rose', 'Book a visit', '/book', 'Two salon founders arranging fresh flowers at the reception desk of an elegant studio'),
      richText('Senior hands only', 'Every stylist at Velvet Rose has at least seven years behind the chair and trains monthly in color and skin science. We take a small number of guests each day on purpose — it is why appointments start on time, why consultations are unhurried, and why our color corrections are booked three weeks out.', 'A senior stylist carefully painting balayage onto a client’s hair in soft window light'),
      stats('The Velvet Rose record', [
        { label: 'Minimum stylist experience', value: '7 years' },
        { label: 'Guests per stylist, per day', value: '6 max' },
        { label: 'Five-star reviews', value: '900+' },
        { label: 'Years open', value: '8' },
      ]),
      testimonial('“They fixed a color disaster from another salon without a hint of judgment — and my hair is healthier now than before the disaster.”', '— Monica D., color client'),
      cta('Experience the difference senior hands make', 'New guests: consultation is always complimentary.', 'Book a visit', '/book'),
    ]),
    page('tpl-salon-book', '/book', 'Book a Visit', 'Book your Velvet Rose appointment — consultations are always complimentary.', [
      hero('Book a visit', 'Tell us the service and the stylist you prefer, and we will confirm within the hour during opening times. For color, we may suggest a consultation first — it is free, and it makes the result.', 'Booking', 'Message us', '/contact', 'A guest booking a salon appointment on a tablet at an elegant reception desk'),
      booking('Appointments that start on time', 'Your stylist is reserved for you alone — no double-booking, ever. Arrive a few minutes early; tea and a warm towel are waiting.', 'Book through our contact page'),
      services('Most loved by new guests', 'Where first visits usually begin.', [
        { title: 'Complimentary Consultation', description: 'Fifteen minutes of honest advice about your hair or skin goals.', price: 'Free' },
        { title: 'Signature Facial', description: 'The full hour of calm.', price: '$120' },
        { title: 'Cut & Style', description: 'The appointment that makes people regulars.', price: 'From $85' },
      ]),
      cta('Planning something special?', 'Bridal parties and group bookings are arranged personally — message us and we will design the morning.', 'Plan with us', '/contact'),
    ]),
    page('tpl-salon-contact', '/contact', 'Contact', 'Find Velvet Rose — 88 Garden Row, open Tuesday to Saturday.', [
      hero('Visit the studio', '88 Garden Row, up the steps with the rose planters. Parking behind the building; the studio is fully step-free accessible via the side entrance.', 'Contact', 'Book a visit', '/book', 'An elegant salon storefront with rose planters and a welcoming glass door on a tree-lined street'),
      contactForm('Message the studio'),
      richText('Hours', 'Tuesday–Friday 10 a.m.–7 p.m. · Saturday 9 a.m.–5 p.m. · Closed Sunday and Monday for rest and education. Gift cards are available at reception and by message.', 'A serene reception desk with a vase of roses and a guest book open to a kind note'),
    ]),
  ],
};
