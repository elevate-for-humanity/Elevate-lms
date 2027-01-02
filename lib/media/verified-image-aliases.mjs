/*
 * Verified image aliases for stale or never-materialized asset paths.
 *
 * Every destination below is an existing repository asset selected by exact
 * basename/format equivalence or by the semantic category of the source use.
 * These are intentionally explicit; do not replace this map with heuristic
 * filename guessing or a generic fallback image.
 */

export const VERIFIED_IMAGE_ALIASES = Object.freeze({
  '/images/pages/nail-tech-hero.webp': '/images/refresh-20261014/nail.webp',
  '/images/pages/secure-server.webp': '/images/refresh-20261014/security.webp',
  // Existing files with corrupt image streams must resolve to a decodable,
  // matching asset too; a successful HTTP response alone is not image proof.
  '/images/pages/barber-hero-main.jpg': '/images/pages/barber-hero-main.webp',
  '/images/healthcare/video-thumbnail-phlebotomy.jpg': '/images/refresh-20261014/phlebotomy.webp',
  '/images/healthcare/video-thumbnail-dental-assistant.jpg': '/images/pages/healthcare-hero.webp',
  '/images/healthcare/program-cna-training.jpg': '/images/pages/cna-nursing-real.webp',
  '/images/healthcare/program-medical-assistant.jpg': '/images/program-media-20261016/medical-assistant.webp',
  '/images/healthcare/program-healthcare-overview.jpg': '/images/pages/healthcare-hero.webp',
  '/images/trades/hero-program-hvac.jpg': '/images/hvac-training-vibrant-2026.webp',
  '/images/heroes/workforce-partner-5.webp': '/images/business/team-4.webp',
  '/images/logo-small.png': '/images/logo.png',
  '/images/logo.jpg': '/images/logo.png',
  '/images/clear-path-main-image.jpg': '/images/pages/workforce-training.webp',
  '/images/healthcare/healthcare-professional-portrait-1.jpg':
    '/images/healthcare/hero-program-medical-assistant.webp',
  '/images/healthcare/healthcare-professional-portrait-2.jpg':
    '/images/healthcare/hero-program-patient-care.webp',
  '/images/icon-72.png': '/icon-72.png',
  '/images/icon-192.png': '/icon-192.png',
  '/images/icon-192x192.png': '/icon-192x192.png',
  '/hero-images/how-it-works-hero.jpg': '/hero-images/how-it-works-hero.webp',
  '/hero-images/business-hero.jpg': '/images/business-collaboration-vibrant-2026.webp',
  '/hero-images/healthcare-category.jpg': '/hero-images/healthcare-category.webp',
  '/hero-images/skilled-trades-category.jpg': '/hero-images/skilled-trades-category.webp',
  '/hero-images/technology-category.jpg': '/hero-images/technology-category.webp',
  '/hero-images/jri-hero.jpg': '/hero-images/jri-hero.webp',
  '/media/programs/efh-cna-hero.jpg': '/media/programs/efh-cna-hero.webp',
  '/branding/logo.png': '/logo.png',
  '/images/programs/efh-hvac-hero.jpg': '/images/hvac-training-vibrant-2026.webp',

  // Tenant-subsite program heroes (Dec 30, 2026 resolution lane A): tenant
  // program pages resolve hero images from the programs row's stored paths,
  // which point at assets that were never materialized under these names.
  // Each destination is the canonical PROGRAM_IMAGES asset for the same
  // program (lib/images/programImages.ts), verified live (HTTP 200).
  '/images/pages/cad-drafting.webp': '/images/refresh-20261014/cad.webp',
  '/images/pages/network-administration.webp': '/images/program-media-20261016/network-administration.webp',
  '/images/pages/network-support.webp': '/images/program-media-20261016/network-support.webp',
  '/images/pages/software-development.webp': '/images/pages/software-development.jpg',
  '/images/pages/programs-hvac-course-hero.jpg': '/images/hvac-hero.webp',
  '/images/programs/administrative-assistant.jpg': '/images/pages/admin-business-hero.webp',
  '/images/programs/bookkeeping.jpg': '/images/refresh-20261014/business.webp',
  '/images/programs/customer-service.jpg': '/images/business/partnership-1.webp',
  '/images/programs/cybersecurity.jpg': '/images/pages/cybersecurity-screen.jpg',
  '/images/programs/data-analytics.jpg': '/images/heroes/lms-analytics.webp',
  '/images/programs/real-estate.jpg': '/images/pages/admin-employers-hero.webp',
  '/images/programs/web-development.jpg': '/images/pages/web-development.webp',
  '/images/programs/efh-barber-hero.jpg': '/images/pages/barber-apprenticeship-hero.jpg',

  // Video/template library thumbnails: use distinct, semantically matched,
  // existing visual assets instead of a universal placeholder.
  '/templates/training-intro.jpg': '/images/pages/training-classroom.webp',
  '/templates/social-promo.jpg': '/images/pages/admin-campaigns-hero.webp',
  '/templates/product-demo.jpg': '/images/pages/admin-dev-studio-detail.webp',
  '/templates/testimonial.jpg': '/images/pages/comp-home-highlight-success.webp',
  '/templates/explainer.jpg': '/hero-images/how-it-works-hero.webp',
  '/templates/announcement.jpg': '/images/business-collaboration-vibrant-2026.webp',
  '/templates/instagram-reel.jpg': '/images/business/collaboration-1.webp',
  '/templates/youtube-intro.jpg': '/images/pages/programs-it-hero.webp',

  // Program catalog images.
  '/media/programs/healthcare-programs-grid-hd.jpg': '/images/pages/healthcare-hero.webp',
  '/media/programs/tax-prep-hd.jpg': '/images/tax/supersonic-tax-hero-2026.webp',
  '/media/programs/building-tech-hd.jpg': '/hero-images/skilled-trades-category.webp',

  // Website template previews and their corresponding thumbnails.
  '/templates/modern-tech.jpg': '/images/pages/programs-it-hero.webp',
  '/templates/professional.jpg': '/images/business/professional-2.jpg',
  '/templates/bold-energy.jpg': '/images/pages/electrical-panel.webp',
  '/templates/warm-community.jpg': '/images/business/collaboration-1.webp',
  '/templates/industrial.jpg': '/hero-images/skilled-trades-category.webp',
  '/templates/healthcare.jpg': '/hero-images/healthcare-category.webp',
  '/templates/academic.jpg': '/images/pages/training-classroom.webp',
  '/templates/startup.jpg': '/images/pages/entrepreneurship.webp',
  '/templates/modern-thumb.jpg': '/images/pages/programs-it-hero.webp',
  '/templates/professional-thumb.jpg': '/images/business/professional-2.jpg',
  '/templates/bold-thumb.jpg': '/images/pages/electrical-panel.webp',
  '/templates/warm-thumb.jpg': '/images/business/collaboration-1.webp',
  '/templates/academic-thumb.jpg': '/images/pages/training-classroom.webp',
  '/templates/industrial-thumb.jpg': '/hero-images/skilled-trades-category.webp',

  // Instructor records do not have verified portrait photography. Route their
  // stale portrait URLs to category-specific training imagery rather than
  // misrepresenting unrelated stock people as named instructors.
  '/instructors/sarah-mitchell.jpg': '/images/pages/medical-assistant-lab.webp',
  '/instructors/marcus-johnson.jpg': '/images/hvac-training-vibrant-2026.webp',
  '/instructors/diane-torres.jpg': '/images/pages/barber-training.webp',
  '/instructors/james-williams.jpg': '/images/pages/workforce-training.webp',
  '/instructors/michael-chen.jpg': '/images/pages/tech-classroom.webp',
  '/instructors/robert-martinez.jpg': '/images/pages/training-classroom.webp',
  '/instructors/david-anderson.jpg': '/images/pages/cdl-driver-seat.webp',
  '/instructors/lisa-thompson.jpg': '/images/pages/office-admin-desk.jpg',
  '/instructors/michael-torres.jpg': '/images/pages/cpr-mannequin.webp',
  '/instructors/patricia-wilson.jpg': '/images/pages/admin-wioa-hero.webp',
  '/instructors/corporate-trainer.jpg': '/images/business-collaboration-vibrant-2026.webp',
});

export function verifiedImageRewrites() {
  return Object.entries(VERIFIED_IMAGE_ALIASES).map(([source, destination]) => ({
    source,
    destination,
  }));
}
