/**
 * The platform's owned media library — tier (b) of the picture pipeline.
 *
 * Every entry is a real file the platform owns and serves from
 * /images/… (verified against the repository's public/images tree,
 * Dec 25, 2026). Deliberately NOT in this index:
 *
 * - /images/partners/… — other businesses' own photography. It belongs
 *   to those businesses; the publish gate blocks it on tenant sites and
 *   the pipeline never selects it.
 * - /images/team/…, /images/testimonials/…, /images/people/… — named,
 *   identifiable platform people (the founder, named instructors and
 *   students). Presenting them as a tenant business's own people is
 *   exactly the dishonesty the honesty rules forbid.
 * - /images/heroes/… — the old shared hero pool the builder used to
 *   backfill from (a stranger at a laptop, captioned as a tenant's
 *   "Student Work"). The pool is the failure pattern this engine
 *   replaces; it is not a library.
 *
 * `people: true` marks portrait photography — an identifiable
 * individual presented as a personality. Those entries are restricted:
 * the pipeline only selects them when the build's context explicitly
 * allows platform people (an Elevate-affiliated program site, where
 * the photography genuinely is the program's own). Activity and
 * training photography — a barber cutting hair, students in a lab —
 * is atmosphere, not a portrait: it carries no `people` flag, because
 * it presents no one as a named person. Independently of this flag,
 * placements that present people as the business's own (team cards,
 * About pages, "our students" copy) resolve only from the business's
 * own uploads — the pipeline enforces that per placement.
 */

export type PlatformImage = {
  /** Site-relative path the tenant renderer serves. */
  path: string;
  /** Subject tags the brief matcher scores against. */
  tags: string[];
  /** A portrait: an identifiable individual presented as a personality. */
  people?: boolean;
};

const img = (path: string, tags: string, people = false): PlatformImage => ({
  path,
  tags: tags.split(/\s+/).filter(Boolean),
  ...(people ? { people: true } : {}),
});

export const PLATFORM_LIBRARY: PlatformImage[] = [
  // — Program photography (the platform's own training imagery) —
  img('/images/programs/barber-hero.webp', 'barber barbershop haircut grooming men salon training'),
  img('/images/programs/efh-barber-hero.webp', 'barber barbershop haircut grooming salon training'),
  img('/images/programs/cdl-hero.webp', 'cdl truck driving transportation logistics road'),
  img('/images/programs/cna-hero.webp', 'cna healthcare nursing patient care medical training'),
  img('/images/programs/efh-cna-hero.jpg', 'cna healthcare nursing patient care medical'),
  img('/images/programs/efh-building-tech-card.jpg', 'building maintenance technician tools repair facilities home handyman remodeling kitchen bathroom renovation'),
  img('/images/programs/efh-building-tech-hero.jpg', 'building maintenance technician tools repair facilities home handyman remodeling kitchen bathroom renovation'),
  img('/images/programs/efh-business-startup-marketing-hero.jpg', 'business startup marketing entrepreneur office'),
  img('/images/programs/efh-esthetician-client-services-card.jpg', 'esthetician skincare spa beauty client services'),
  img('/images/programs/esthetician-host-recruitment-2026.webp', 'esthetician skincare spa beauty salon'),
  img('/images/programs/nail-training-premium-2026.webp', 'nail manicure nail tech beauty salon hands'),
  img('/images/programs/workforce-readiness-hero.webp', 'workforce readiness career training classroom'),
  img('/images/programs/accounting-financial-empowerment-hero.png', 'accounting bookkeeping finance numbers office'),
  img('/images/programs/financial-literacy-flyer.jpg', 'finance literacy money budget classroom'),
  img('/images/programs/irs-enrolled-agent-ea.webp', 'tax irs accounting enrolled agent office'),
  img('/images/programs/hvac/elevate-20261029/gauges.webp', 'hvac gauges tools technician equipment'),
  img('/images/programs/hvac/elevate-20261029/lab-overview.webp', 'hvac lab training equipment workshop'),
  img('/images/programs/hvac/elevate-20261029/recovery.webp', 'hvac recovery equipment technician tools'),
  img('/images/programs/hvac/elevate-20261029/small-appliance.webp', 'appliance repair tools technician kitchen home'),
  img('/images/programs/hvac/elevate-20261029/group-learning.webp', 'hvac training class students learning'),
  img('/images/programs/hvac/elevate-20261029/instructor-demo.webp', 'hvac instructor demonstration training'),
  img('/images/programs/refresh-20261101/beauty.webp', 'beauty salon cosmetology style'),
  img('/images/programs/refresh-20261101/business.webp', 'business office professional meeting'),
  img('/images/programs/refresh-20261101/employers.webp', 'employers workplace team hiring'),
  img('/images/programs/refresh-20261101/home.webp', 'training career welcome students'),
  img('/images/programs/cosmetology/nail-art-bedazzled.webp', 'nails nail art manicure close-up beauty'),
  img('/images/programs/cosmetology/nail-art-crystal-lines.webp', 'nails nail art manicure close-up beauty'),
  img('/images/programs/cosmetology/nail-art-gemstone.webp', 'nails nail art manicure close-up beauty'),
  img('/images/programs/cosmetology/nail-art-gold.webp', 'nails nail art manicure close-up beauty'),
  // — Healthcare —
  img('/images/healthcare/hero-program-medical-assistant.jpg', 'medical assistant healthcare clinic training'),
  img('/images/healthcare/hero-program-medical-assistant.webp', 'medical assistant healthcare clinic training'),
  img('/images/healthcare/hero-program-patient-care.jpg', 'patient care healthcare nursing training'),
  img('/images/healthcare/hero-program-patient-care.webp', 'patient care healthcare nursing training'),
  img('/images/healthcare/hero-program-phlebotomy.jpg', 'phlebotomy blood draw healthcare lab'),
  img('/images/healthcare/program-cna-training.jpg', 'cna training healthcare nursing students'),
  img('/images/healthcare/program-healthcare-overview.jpg', 'healthcare medical training overview'),
  img('/images/healthcare/program-medical-assistant.jpg', 'medical assistant healthcare clinic'),
  img('/images/healthcare/video-thumbnail-dental-assistant.jpg', 'dental assistant healthcare clinic'),
  img('/images/healthcare/video-thumbnail-phlebotomy.jpg', 'phlebotomy blood draw lab healthcare'),
  // — Beauty —
  img('/images/beauty/barber-hero.webp', 'barber barbershop haircut salon'),
  img('/images/beauty/cosmetology-hero.webp', 'cosmetology hair salon styling beauty'),
  img('/images/beauty/cosmetology.webp', 'cosmetology hair salon styling beauty'),
  img('/images/beauty/esthetician.webp', 'esthetician skincare spa facial beauty'),
  img('/images/beauty/esthetics-hero.webp', 'esthetics skincare spa beauty'),
  img('/images/beauty/hero-program-barber.webp', 'barber program training barbershop'),
  img('/images/beauty/nails-hero.webp', 'nails manicure nail salon beauty'),
  img('/images/beauty/program-barber-training.jpg', 'barber training barbershop students'),
  img('/images/beauty/program-beauty-training.jpg', 'beauty training cosmetology salon students'),
  // — Business and workplace —
  img('/images/business/collaboration-1.webp', 'collaboration teamwork office meeting'),
  img('/images/business/office-admin.webp', 'office administration desk computer work'),
  img('/images/business/partnership-1.webp', 'partnership handshake business meeting'),
  img('/images/business/professional-2.jpg', 'professional business portrait office', true),
  // — Hero photography —
  img('/images/hero/hero-barber.webp', 'barber barbershop grooming hero'),
  img('/images/hero/hero-beauty-wellness.webp', 'beauty wellness spa salon hero'),
  img('/images/hero/hero-business.webp', 'business professional office hero'),
  img('/images/hero/hero-career-services.webp', 'career services guidance office hero'),
  img('/images/hero/hero-community.webp', 'community people gathering hero'),
  img('/images/hero/hero-hands-on-training.webp', 'hands-on training workshop tools hero home repair handyman work'),
  img('/images/hero/hero-healthcare.jpg', 'healthcare medical hero'),
  img('/images/hero/hero-main-welcome.webp', 'welcome training career hero'),
  img('/images/hero/hero-tech-careers.webp', 'technology careers computer hero'),
  img('/images/hero/admin-hero.webp', 'administration office hero'),
  // — Licensed stock the platform already hosts (Pexels library) —
  img('/images/pexels/apprentice.webp', 'apprentice training learning workshop'),
  img('/images/pexels/barber-hero.webp', 'barber barbershop haircut'),
  img('/images/pexels/bookkeeping.webp', 'bookkeeping accounting calculator desk'),
  img('/images/pexels/business.webp', 'business office meeting'),
  img('/images/pexels/cdl.webp', 'cdl truck driving road'),
  img('/images/pexels/cna.webp', 'cna healthcare nursing care'),
  img('/images/pexels/cosmetology.webp', 'cosmetology salon hair beauty'),
  img('/images/pexels/culinary.webp', 'culinary cooking kitchen chef'),
  img('/images/pexels/cybersecurity.webp', 'cybersecurity computer network security screen'),
  img('/images/pexels/diesel.webp', 'diesel mechanic engine truck'),
  img('/images/pexels/electrical.webp', 'electrical electrician wires tools home repair lighting house handyman'),
  img('/images/pexels/employer.webp', 'employer workplace team hiring'),
  img('/images/pexels/esthetician.webp', 'esthetician skincare spa'),
  img('/images/pexels/forklift.webp', 'forklift warehouse logistics'),
  img('/images/pexels/graduation.webp', 'graduation celebration students achievement'),
  img('/images/pexels/hvac.webp', 'hvac air conditioning unit technician'),
  img('/images/pexels/lms.webp', 'learning computer laptop online course'),
  img('/images/pexels/medical-assistant.webp', 'medical assistant healthcare clinic'),
  img('/images/pexels/nail-tech.webp', 'nail technician manicure salon'),
  img('/images/pexels/network.webp', 'network technology cables server'),
  img('/images/pexels/pharmacy.webp', 'pharmacy medication shelves'),
  img('/images/pexels/phlebotomy.webp', 'phlebotomy blood draw lab'),
  img('/images/pexels/plumbing.webp', 'plumbing plumber pipes tools home repair bathroom kitchen sink handyman'),
  img('/images/pexels/project.webp', 'project planning teamwork desk'),
  img('/images/pexels/store.webp', 'store retail shop interior'),
  img('/images/pexels/webdev.webp', 'web development code screen laptop'),
  img('/images/pexels/welding.webp', 'welding sparks metal workshop'),
  // — Course and program media —
  img('/images/courses/epa608-course-20261102.webp', 'epa 608 hvac certification study'),
  img('/images/courses/epa608-workbook-20261102.webp', 'epa 608 workbook study materials'),
  img('/images/courses/prestige-barber-beauty-program.webp', 'barber beauty program training salon'),
  img('/images/courses/prestige-barbering.webp', 'barbering training barbershop'),
  img('/images/courses/prestige-cosmetology.webp', 'cosmetology training salon'),
  img('/images/courses/prestige-esthetics.webp', 'esthetics skincare training spa'),
  img('/images/courses/prestige-nail-technology.webp', 'nail technology manicure training'),
  img('/images/program-media-20261016/hospitality.webp', 'hospitality hotel service'),
  img('/images/program-media-20261016/medical-assistant.webp', 'medical assistant healthcare'),
  img('/images/program-media-20261016/network-administration.webp', 'network administration computers technology'),
  img('/images/program-media-20261016/network-support.webp', 'network support technology computers'),
  img('/images/program-media-20261016/patient-care.webp', 'patient care healthcare nursing'),
  img('/images/program-media-20261016/pharmacy-technician.webp', 'pharmacy technician medication'),
  img('/images/program-media-20261016/qma.webp', 'medication aide healthcare care'),
  img('/images/program-media-20261016/start-hospitality.webp', 'hospitality service career start'),
  img('/images/engagement/apprenticeships-earn-while-you-learn.webp', 'apprenticeship earn learn training'),
  img('/images/engagement/barber-apprenticeship-reel.webp', 'barber apprenticeship training'),
  img('/images/engagement/cdl-training-reel.webp', 'cdl training truck driving'),
  img('/images/engagement/cosmetology-apprenticeship-reel.webp', 'cosmetology apprenticeship salon'),
  img('/images/engagement/hvac-training-reel.webp', 'hvac training technician'),
  // — Licensed Envato photography the platform already hosts —
  img('/images/licensed-envato/blog-employer-funding-ba2ff192.webp', 'employer funding business meeting'),
  img('/images/licensed-envato/blog-funding-c6f603b0.webp', 'funding finance planning desk'),
  img('/images/licensed-envato/blog-learning-08e3d270.webp', 'learning study students classroom'),
  img('/images/licensed-envato/jri-workshop-c6cbd984.webp', 'workshop training hands-on'),
  img('/images/licensed-envato/resources-study-378c48c4.webp', 'study resources books learning'),
];

/** The platform's own branded share card — the always-available right
 * picture of last resort. When no owned or library picture fits a slot,
 * the cure is this card (the platform's own brand, presenting no one
 * and claiming nothing about the business), never a block and never a
 * borrowed picture. Verified live at this path. */
export const PLATFORM_BRAND_CARD = '/images/Elevate_for_Humanity_logo_81bf0fab.jpg';

/** Directories that are never library material for a tenant build, kept
 * as data so the gate and the sweep can name the pattern. */
export const NON_LIBRARY_IMAGE_PREFIXES = [
  '/images/partners/',
  '/images/team/',
  '/images/testimonials/',
  '/images/people/',
  '/images/heroes/',
] as const;
