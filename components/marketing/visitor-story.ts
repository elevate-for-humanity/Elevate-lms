import {
  PRIVATE_ROUTE_PREFIXES,
  PUBLIC_ROUTE_REGISTRY,
} from '@/lib/navigation/public-route-registry';

// Only editorial copy goes to the narration service. Never send the current
// URL, a query string, a form field or text scraped from a visitor's session.
type Story = {
  topic: string;
  lines: [string, string, string];
  photos: [string, string, string];
  href: string;
  action: string;
  film?: string;
};
const careers: Story = {
  topic: 'Career training',
  lines: [
    'What kind of work would you like to do every day?',
    'At Elevate for Humanity, you can explore careers in the trades, healthcare, beauty and business.',
    'Choose a program to see what you’ll learn, how long it takes and how to apply.',
  ],
  photos: ['workforce-training', 'healthcare-classroom', 'about-career-pathways'],
  film: 'hero-home-fast',
  href: '/programs',
  action: 'Explore programs',
};
const apply = { href: '/apply', action: 'Choose an application' };
const contact = { href: '/contact', action: 'Talk with Elevate' };
const paths: [RegExp, Story][] = [
  [
    /prestige-elevation/,
    {
      topic: 'Workspace and services',
      lines: [
        'Need a place to meet a client or teach a class?',
        'Take a look at the space, the services and the room options at Prestige Elevation.',
        'Ask about availability for your event or appointment before making plans.',
      ],
      photos: ['business-meeting', 'about-team-hero', 'employer-handshake'],
      ...contact,
    },
  ],
  [
    /rise-forward|donate|volunteer|philanthropy/,
    {
      topic: 'Community support',
      lines: [
        'What can help someone stay in training?',
        'Access to supplies and support can make the difference between starting a course and finishing it.',
        'Ask how you can support learners through a contribution or by sharing your skills.',
      ],
      photos: ['for-students-hero', 'about-supportive-services', 'graduation-ceremony'],
      ...contact,
    },
  ],
  [
    /skilled-trades|automotive|construction|electrical|welding|plumbing/,
    {
      topic: 'Skilled trades',
      lines: [
        'Do you like working with your hands and solving practical problems?',
        'Explore the tools, safety practices and supervised training involved in your trade.',
        'Ask which credentials employers look for and where you can practice.',
      ],
      photos: ['skilled-trades-sector', 'construction-trades', 'workforce-training'],
      ...contact,
    },
  ],
  [
    /platform|licenses|mobile-app|online-apps/,
    {
      topic: 'Learning tools',
      lines: [
        'Want to bring training and progress tracking together?',
        'Explore how Elevate supports learning, instruction and coordination across a team.',
        'Tell us who will use the tools and what you need to manage.',
      ],
      photos: ['technology-sector', 'business-meeting', 'it-help-desk'],
      ...contact,
    },
  ],
  [
    /community|resources|student-support|advising|^\/services$|^\/support$/,
    {
      topic: 'Community resources',
      lines: [
        'What would help you take the next step?',
        'Explore support for training, job searches and the practical challenges of balancing school and work.',
        'Tell our team which services you need and where you’re located.',
      ],
      photos: ['student-support-hero', 'career-coaching', 'about-supportive-services'],
      ...contact,
    },
  ],
  [
    /cpr|first-aid/,
    {
      topic: 'CPR and first aid',
      lines: [
        'Would you know how to respond in an emergency?',
        'Review the course format and hands-on skills practice. Ask your employer which credential you need.',
        'Confirm the class date, location and certification requirements.',
      ],
      photos: ['cpr-training-real', 'cpr-first-aid', 'healthcare-classroom'],
      ...contact,
    },
  ],
  [
    /blog|reels|news|stories|reviews|testimonials/,
    {
      topic: 'Stories from Elevate',
      lines: [
        'What does a career change look like up close?',
        'Hear about the choices people make as they learn new skills and prepare for work.',
        'Find the training pathway that fits your own goals.',
      ],
      photos: ['for-students-hero', 'about-career-training', 'graduation-ceremony'],
      href: '/programs',
      action: 'Explore programs',
    },
  ],
  [
    /host-shops?|host-site/,
    {
      topic: 'Host shops',
      lines: [
        'Own a barbershop, salon, nail studio or spa?',
        'Joining Elevate’s host shop network is free. Mentor an apprentice as they practice services under your supervision.',
        'Tell Elevate about your shop, your license and the training you can offer.',
      ],
      photos: ['barber-shop-interior', 'cosmetology-hero', 'nail-technician'],
      href: '/partners/host-shop/apply',
      action: 'Apply to host',
    },
  ],
  [
    /barber(?!-and-beauty|-beauty)/,
    {
      topic: 'Barbering',
      lines: [
        'A clean fade starts before the clippers touch hair.',
        'Learn to consult with clients, prepare your tools and practice your technique with a mentor.',
        'Explore the apprenticeship requirements and find out how a host shop fits into your training.',
      ],
      photos: ['barber-hands-on-bright', 'barber-fade', 'barber-apprentice-learning'],
      film: 'barber-hero-final',
      ...apply,
    },
  ],
  [
    /nail|esthetic|cosmet|beauty/,
    {
      topic: 'Beauty apprenticeships',
      lines: [
        'Your clients trust you with more than a look.',
        'From preparing a clean station to choosing a service, supervised practice helps you build that trust.',
        'Check your trade’s training requirements and ask how to connect with a host shop.',
      ],
      photos: ['cosmetology-hero', 'nail-tech-hero', 'cosmetology-apprenticeship-hero'],
      ...apply,
    },
  ],
  [
    /hvac|epa-608/,
    {
      topic: 'HVAC',
      lines: [
        'When an air conditioner stops cooling, where do you start?',
        'Explore how technicians use tools, readings and safe work practices to narrow down the problem.',
        'Review the training and ask about preparation for the EPA Section 608 exam.',
      ],
      photos: ['hvac-unit', 'hvac-tools', 'hvac-technician'],
      film: 'hvac-hero-final',
      ...contact,
    },
  ],
  [
    /bookkeeping|quickbooks|accounting/,
    {
      topic: 'Bookkeeping',
      lines: [
        'Your bank statement and your records disagree. Can you find the missing transaction?',
        'See how bookkeeping connects receipts, account balances and reports.',
        'Review the course and ask which software and certification exams it covers.',
      ],
      photos: ['bookkeeping-ledger', 'bookkeeping', 'business-meeting'],
      ...contact,
    },
  ],
  [
    /scholarships|check-eligibility|funding|financial-aid|tuition|financing|grants|workone|wioa|workforce-ready/,
    {
      topic: 'Paying for training',
      lines: [
        'Wondering what training could cost you?',
        'Funding depends on the program and your eligibility. Ask what’s covered, including books and exam fees.',
        'Check your options before you commit to a payment plan.',
      ],
      photos: ['funding-hero', 'career-coaching', 'financial-aid-page-1'],
      href: '/check-eligibility',
      action: 'Check eligibility',
    },
  ],
  [
    /employer|hire-graduates|partner|agencies|sponsor/,
    {
      topic: 'Workforce partnerships',
      lines: [
        'Who will you need on your team next?',
        'Share the jobs you’re hiring for and the skills you need on day one.',
        'Talk with Elevate about referrals, training or hosting apprentices.',
      ],
      photos: ['employer-hero', 'about-employer-partners', 'employer-handshake'],
      film: 'employer-hero',
      href: '/partners/apply',
      action: 'Start a partnership',
    },
  ],
  [
    /testing|exam|certiport|certification/,
    {
      topic: 'Testing',
      lines: [
        'Ready to show what you know?',
        'Match the exact exam to your training. Check the identification, voucher and equipment requirements.',
        'Ask the testing team to confirm your exam and available dates before you book.',
      ],
      photos: ['testing-page-1', 'certifications', 'graduation-ceremony'],
      ...contact,
    },
  ],
  [
    /apprentice/,
    {
      topic: 'Apprenticeships',
      lines: [
        'What if your workplace could also be your classroom?',
        'An apprenticeship pairs supervised work with related instruction. Each trade has its own requirements.',
        'Compare the trades and learn what you need to get started.',
      ],
      photos: ['apprenticeships-hero', 'barber-apprentice-learning', 'construction-trades'],
      ...apply,
    },
  ],
  [
    /phlebotomy|dental|qma|cna|healthcare|medical|pharmacy|patient-care/,
    {
      topic: 'Healthcare',
      lines: [
        'Picture yourself helping a patient feel at ease.',
        'Healthcare roles call for careful communication and practical skills. Look for the training that fits the role you want.',
        'Check entry requirements and ask about clinical practice and exams.',
      ],
      photos: ['healthcare-hero', 'cna-vitals', 'healthcare-classroom'],
      ...contact,
    },
  ],
  [
    /cdl|truck-driving/,
    {
      topic: 'Commercial driving',
      lines: [
        'Could your next job put you behind the wheel?',
        'Compare driving programs and ask how classroom learning connects with time on the road.',
        'Confirm permit requirements, training locations and scheduling before applying.',
      ],
      photos: ['cdl-driver-seat', 'cdl-loading-dock', 'cdl-training'],
      film: 'cdl-hero',
      ...contact,
    },
  ],
  [
    /data-analytics|technology|cybersecurity|web-development|it-support/,
    {
      topic: 'Technology',
      lines: [
        'Like figuring out why something stopped working?',
        'Explore how technology careers turn troubleshooting and customer support into practical skills.',
        'Ask which tools you’ll use and what projects you can show an employer.',
      ],
      photos: ['technology-sector', 'it-help-desk', 'programs-it-hero'],
      ...contact,
    },
  ],
  [
    /business|entrepreneur|tax-prep/,
    {
      topic: 'Business skills',
      lines: [
        'What would it take to turn your idea into a business?',
        'Start with the people you serve, what it costs to reach them and how you’ll track each sale.',
        'Compare the business courses and choose a skill to practice first.',
      ],
      photos: ['business-sector', 'bookkeeping-ledger', 'business-meeting'],
      ...apply,
    },
  ],
  [
    /jobs|career-services|employment|job-|resume|^\/jri$/,
    {
      topic: 'Career support',
      lines: [
        'Getting ready for an interview?',
        'Choose one project from training and practice explaining the problem you solved and the result.',
        'Ask the team about your résumé, interview preparation and next steps.',
      ],
      photos: ['career-services-hero', 'career-coaching', 'employer-handshake'],
      ...contact,
    },
  ],
  [
    /apply|admission|getting-started|how-it-works/,
    {
      topic: 'Getting started',
      lines: [
        'Ready to take the first step?',
        'Choose the application that matches your goal. Students, employers and host shops have different paths.',
        'Have your contact details ready and review the next steps after you submit.',
      ],
      photos: ['apply-hero', 'student-support-hero', 'about-career-training'],
      ...apply,
    },
  ],
  [
    /about|contact|faq|help|support|location/,
    {
      topic: 'Meet Elevate',
      lines: [
        'You don’t have to have your entire career mapped out.',
        'Tell us what you enjoy doing, what experience you have and when you can train.',
        'Explore programs or reach out with a question about your next step.',
      ],
      photos: ['about-hero', 'career-counseling', 'for-students-hero'],
      href: '/programs',
      action: 'See training options',
    },
  ],
];
// Narration is selected by canonical path, never by user-supplied text.
const introductions: Record<string, string> = {
  '/metrics': 'Want to see how Elevate is doing? Start with the numbers the platform publishes.',
  '/implementation':
    'Bringing Elevate to your organization? Walk through how implementation works, step by step.',
  '/platform/standards': 'See the standards the Elevate platform is built and checked against.',
  '/platform/sponsors':
    'Thinking about sponsoring training? See how sponsors support learners and programs.',
  '/platform/how-it-works':
    'How does Elevate fit together? Follow a learner from application to credential.',
  '/platform/student-portal/handbook':
    'New to the student portal? The handbook walks through what you can do there.',
  '/webinars': 'Join a live session to hear training topics explained and questions answered.',
  '/alumni': 'Finished your program? Stay connected with Elevate after graduation.',
  '/for-partners':
    'Looking to work with Elevate as a partner? Tell us what your organization offers.',
  '/industries':
    'Which industries are hiring trained graduates? Browse the fields Elevate prepares people for.',
  '/partner-directory':
    'Searching for an organization in the Elevate partner network? Browse the directory.',
  '/partners/referral': 'Know someone who could use training? Refer them and the team will follow up.',
  '/texas':
    'Located in Texas and looking at training? See how to explore Elevate programs from where you are.',
  '/gary-indiana':
    'In Gary or Northwest Indiana? See the training options within reach of your neighborhood.',
  '/barber-apprenticeship-indianapolis':
    'Want to train as a barber in Indianapolis? Train in a real shop while you learn.',
  '/cdl-training-indianapolis':
    'Ready to earn your CDL in Indianapolis? See how the training is scheduled.',
  '/cna-training-indianapolis':
    'Thinking about CNA training in Indianapolis? See what the program covers and how clinicals work.',
  '/hvac-training-indianapolis':
    'Interested in HVAC training in Indianapolis? See how hands-on lab practice is built in.',
  '/programs/financial-literacy':
    'Want a steadier handle on money? This class covers budgeting, credit and everyday decisions.',
  '/fssa': 'Connected with an FSSA program? See how training and support services fit together.',
  '/find-workone/central-indiana':
    'In Central Indiana? Find your WorkOne office and what to bring to your first visit.',
  '/find-workone/northwest-indiana':
    'In Northwest Indiana? Find your WorkOne office and what to bring to your first visit.',
  '/find-workone/northeast-indiana':
    'In Northeast Indiana? Find your WorkOne office and what to bring to your first visit.',
  '/find-workone/southern-indiana':
    'In Southern Indiana? Find your WorkOne office and what to bring to your first visit.',
  '/partners/host-shops/barber':
    'Have a chair and time to teach? Show a new barber how you take a client from consultation to a finished cut.',
  '/partners/host-shops/cosmetology':
    'Turn everyday salon appointments into lessons in consultation, sectioning and styling.',
  '/partners/host-shops/esthetician':
    'Show a future esthetician how you prepare a treatment space and talk with a client about their skin.',
  '/partners/host-shops/nail-technician':
    'Could your nail studio teach a new technician how to set up a clean station and deliver a consistent service?',
  '/prestige-elevation':
    'Looking for a professional space for your next meeting, class or appointment?',
  '/prestige-elevation/rooms':
    'How many people are coming, and what room setup would make your meeting work?',
  '/prestige-elevation/services':
    'Planning a service at Prestige? Start by choosing what you need and when you’d like to visit.',
  '/prestige-elevation/barber':
    'Looking for a cut or a beauty service? Check the options at Prestige before your visit.',
  '/rise-forward-foundation':
    'One unexpected expense can derail a training plan. See how Rise Forward supports learners.',
  '/donate': 'Want to help a learner cover a practical need during training?',
  '/employers/directory':
    'Looking for employers in a particular field? Start with the directory and explore potential connections.',
  '/about/elizabeth-greene':
    'Meet Elizabeth Greene, the founder of Elevate for Humanity, and learn why she built a bridge between training and work.',
  '/about/team':
    'Meet the people who help students choose programs, work through questions and prepare for employment.',
  '/resources':
    'Looking for help with a barrier to training? Start with the student and community resources here.',
  '/microcourses': 'Have one skill in mind? Look for a short course that focuses on that skill.',
  '/career-services': 'Could you explain a skill you learned in class to a hiring manager?',
  '/services':
    'Need training, testing or support with your next career move? Find the service that fits.',
  '/programs':
    'Compare career paths by the work you’ll do, the time you’ll need and the credential you want.',
  '/jobs':
    'Found an opening you like? Compare the job description with your experience before you apply.',
  '/apprenticeships/indiana':
    'Looking for a place to learn a trade in Indiana? Start by checking which employers and trades are available near you.',
  '/how-it-works':
    'From your first question to your first class, here’s how to get started at Elevate.',
  '/barber-and-beauty-apprenticeships':
    'Hair, skin, nails or barbering? Choose the services you’d like to practice with a mentor.',
  '/apprenticeship-sponsor':
    'Thinking about training apprentices at your business? Ask which responsibilities belong to the sponsor and which belong to the employer.',
  '/programs/cna':
    'Nursing assistants help people with everyday care while protecting their comfort and dignity.',
  '/programs/medical-assistant':
    'Interested in both patient care and the work that keeps a medical office running?',
  '/programs/phlebotomy':
    'A patient is nervous about a blood draw. How would you explain what happens next?',
  '/programs/qma':
    'Already working in care? Check the prerequisites for training as a qualified medication aide.',
  '/programs/cosmetology-apprenticeship':
    'A client brings a photo of a new style. What questions would you ask before starting?',
  '/programs/esthetician-apprenticeship':
    'Great skin care starts with listening to the client and preparing the treatment area.',
  '/programs/nail-technician-apprenticeship':
    'A precise manicure begins with a clean station, prepared tools and a clear plan for the service.',
  '/funding':
    'Before you pay for training, explore which sources of support might fit your situation.',
  '/funding/wioa':
    'Interested in workforce funding through WIOA? Ask your local WorkOne office about eligibility and approved training.',
  '/funding/wrg':
    'Considering Indiana’s Workforce Ready Grant? Check whether your chosen program and credential qualify.',
  '/jri': 'Practice communication, professionalism and time management with Job Ready Indy.',
  '/funding/state-programs':
    'Explore state training programs and check which ones serve your location and career path.',
  '/scholarships':
    'Check each scholarship’s deadline, eligibility rules and required documents before starting your application.',
  '/check-eligibility':
    'Have a program in mind? Use this eligibility check to start exploring potential funding.',
  '/tuition-fees': 'What’s included in tuition, and which expenses might be billed separately?',
  '/employers': 'What skills would make a new hire ready to contribute on their first day?',
  '/for-agencies':
    'Helping a client choose a training provider? Ask about referral steps and how to coordinate support.',
  '/platform': 'Explore how Elevate connects courses, instruction and progress tracking.',
  '/platform/providers':
    'Managing programs across several instructors? See how a provider can coordinate training.',
  '/licenses/enterprise-review':
    'Bring your licensing questions, team size and technical requirements to an enterprise review.',
  '/approvals':
    'Check the agency and scope of each approval. An approval for one program may apply only to that program.',
  '/institutional-governance':
    'Learn how Elevate is organized, who oversees its work and where to direct a question about policy.',
  '/success-stories':
    'Meet people who turned a decision to start training into a new direction at work.',
  '/contact':
    'When you contact Elevate, include your program of interest and the best way to reach you.',
  '/blog': 'Read the latest updates and practical advice about training and career choices.',
  '/reels': 'Take a quick look at the people, places and skills behind Elevate’s programs.',
  '/mobile-app':
    'Want to reach your learning tools from your phone? Review the setup steps for your device.',
  '/faq':
    'Wondering about enrollment, funding or how long training takes? Start with the questions students ask most.',
  '/partners': 'Looking for a training partner for your organization? Tell us who you serve.',
  '/student-support':
    'If a problem is getting in the way of training, reach out early so the team can help you plan.',
  '/student-resources': 'Find learning resources and support for the next step in your program.',
  '/advising':
    'Bring your career goal, work schedule and questions about training to an advising conversation.',
  '/tuition':
    'Compare tuition for the programs you’re considering and ask for a written cost breakdown.',
  '/financing':
    'Before choosing a payment plan, compare the deposit, payment dates and total cost.',
  '/grants': 'Explore grant opportunities and ask which training expenses each grant can cover.',
  '/find-workone':
    'Use your location to find a WorkOne office and ask what to bring to an appointment.',
  '/microclasses': 'Short on time? Look for a focused class you can fit into your week.',
  '/barber-beauty-network':
    'Looking for a connection in barbering, hair, skin care or nail services? Explore the network.',
  '/community': 'Looking for local support while you train? Explore connections in your community.',
  '/online-apps': 'Find the online tool for your task and check which account you’ll need.',
  '/platform/workforce-boards':
    'Coordinating training across providers? Ask how your workforce board can track progress and outcomes.',
  '/programs/administrative-assistant':
    'Keeping schedules, files and messages in order can make an entire office run better.',
  '/programs/tax-preparation':
    'Interested in preparing returns? Explore how tax preparers organize documents and work with clients.',
  '/programs/business-startup':
    'Who is your first customer, what do they need and what will it cost you to serve them?',
  '/programs/dental-assistant':
    'A dental assistant helps prepare the room and supports the patient and dentist throughout a visit.',
  '/programs/automotive-technician':
    'A driver hears a noise every time they brake. What would you ask before starting an inspection?',
  '/programs/data-analytics':
    'Sales changed last month. Can you use the data to show where the change happened?',
};
const leadPhotos: Record<string, string> = {
  '/partners/host-shops/cosmetology': 'cosmetology',
  '/partners/host-shops/esthetician': 'cosmetology-hero',
  '/partners/host-shops/nail-technician': 'nail-tech-hero',
  '/programs/nail-technician-apprenticeship': 'nail-technician',
  '/programs/cna': 'cna-vitals',
  '/programs/phlebotomy': 'phlebotomy-real',
  '/find-workone': 'workone-partners',
};
// Keep marketing media out of transactions, identity and records workflows.
const excluded =
  /\/(?:confirm|documents|discussions|payment-setup|waitlist|request-info|enrollment-success|federal-compliance|disclosures|consumer-disclosures|contracts|copyright|dmca|file-manager|thankyou|survey|operator|update-password|password-reset|privacy-policy|terms-of-service|refund-policy|attendance-policy|sms-terms|email|partner-upload|import|upload|portal[s]?|operator|offline|file-manager|card|booking|share|membership|subscription|trial|next-steps|checkout|enrollment-v2|credential|ferpa|auth|login|sign-in|logout|signup|register|password|reset-password|forgot-password|admin|account|dashboard|portal|student|learner|staff|instructor|case-manager|provider|workforce-board|onboarding|invite|certificate[s]?|credentials|verify|access|billing[^/]*|checkout|beauty-checkout|banking|payments?|pay|cart|enroll|applications|apply\/.+|confirmation|success|record[s]?|private|messages|profile|settings|signed|sign|mou|agreement|preview|edit|manage|sites|tenant-site|store|tax|tax-software|apps|api|legal|privacy|terms|cookies|compliance|policies|orientation|analytics|reports|studio|internal|inbox)(?:\/|$)/;
export function visitorStory(path: string): Story | null {
  const route = path.split(/[?#]/)[0].toLowerCase().replace(/\/+$/, '') || '/';
  if (
    !/^\/[a-z0-9/-]*$/.test(route) ||
    excluded.test(route) ||
    PRIVATE_ROUTE_PREFIXES.some((prefix) => route === prefix || route.startsWith(prefix + '/')) ||
    (route !== '/apply' && route.endsWith('/apply'))
  )
    return null;
  const page = PUBLIC_ROUTE_REGISTRY.find((entry) => entry.path === route);
  if (page && ['Store', 'Legal'].includes(page.category)) return null;
  const base = paths.find(([pattern]) => pattern.test(route))?.[1] ?? careers;
  const story = base.href === route ? { ...base, ...contact } : base;
  if (!page || route === '/') return story;
  const [hook, detail, cta] = story.lines;
  const lead = leadPhotos[route];
  const lines: Story['lines'] = [introductions[route] ?? hook, detail, cta];
  if (route === '/institutional-governance' || route === '/approvals') {
    return {
      ...story,
      topic: 'About Elevate',
      ...contact,
      photos: ['about-team-hero', 'business-meeting', 'about-hero'],
      lines: [
        lines[0],
        'Review the information here and make a note of the specific policy or program you’re researching.',
        'Contact Elevate if you need supporting documentation.',
      ],
    };
  }
  if (route === '/programs/data-analytics')
    lines[1] =
      'See how organizing information and building a chart can help a team decide what to do next.';
  if (route === '/employers/directory')
    lines[1] =
      'Identify organizations in your area and ask about current opportunities and required skills.';
  return {
    ...story,
    lines,
    photos: lead ? [lead, story.photos[1], story.photos[2]] : story.photos,
  };
}
