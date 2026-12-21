import { logger } from '@/lib/logger';
import { getProgramHeroImage } from '@/lib/images/programImages';
import { shopGalleryForProgram, shopVideoForProgram } from '@/lib/partners/curated-shop-media';
import { matchesHostShopProgram } from '@/lib/programs/host-shop-programs';
import { getHostShopNetwork } from '@/lib/programs/host-shop-network';
import HostShopPlacementGuideClient from './HostShopPlacementGuideClient';

export default async function HostShopPlacementGuide({ programSlug }: { programSlug: string }) {
  try {
    const network = await getHostShopNetwork(true);
    const heroImage = getProgramHeroImage(programSlug);
    const shops = network
      .filter((shop) => matchesHostShopProgram(shop, programSlug))
      .map((shop) => {
        const gallery = shopGalleryForProgram(shop.slug, shop.gallery ?? [], programSlug, shop.logo).filter(
          (photo) => photo.url !== heroImage,
        );
        return { ...shop, gallery, image: gallery?.[0]?.url, videoUrl: shopVideoForProgram(shop.slug, shop.videoUrl, programSlug) };
      });
    return <HostShopPlacementGuideClient programSlug={programSlug} shops={shops} />;
  } catch (cause) {
    // The directory is optional for viewing the program. Never substitute
    // unapproved shops, or imply that a failed lookup means zero openings.
    logger.error('[host-shop-placement] approved directory unavailable', cause, { programSlug });
    return (
      <section className="mx-auto max-w-7xl px-4 py-8" role="status">
        <p>Host shop listings are temporarily unavailable.</p>
        <a className="font-bold underline" href="/contact">Contact admissions about placement</a>
      </section>
    );
  }
}
