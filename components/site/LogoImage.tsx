import Image, { type ImageProps } from 'next/image';
import { PLATFORM_DEFAULTS } from '@/lib/config/platform-config';

type LogoImageProps = Omit<ImageProps, 'src' | 'alt'> & {
  alt?: string;
};

/**
 * Single source of truth for the Elevate logo image.
 * Pins quality=85 to match images.qualities config and prevent
 * server/client hydration mismatches from differing quality defaults.
 */
export default function LogoImage({
  alt = PLATFORM_DEFAULTS.orgName,
  quality = 85,
  style,
  ...props
}: LogoImageProps) {
  // Dec 7, 2026: the header logo failed to decode on a 404 render — the
  // WebP-only image optimizer stalls on cold revisions (documented in
  // apps/marketing/next.config.mjs). The logo is a small fixed asset;
  // serve it unoptimized so it can never block on the optimizer.
  return (
    <Image
      src="/images/logo.png"
      alt={alt}
      quality={quality}
      unoptimized
      style={{ width: 'auto', ...style }}
      {...props}
    />
  );
}
