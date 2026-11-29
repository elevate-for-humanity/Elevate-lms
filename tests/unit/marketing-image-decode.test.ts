import sharp from 'sharp';
import {statSync} from 'node:fs';
import {REVIEWED_HOST_SHOP_MEDIA} from '@/lib/partners/reviewed-shop-program-media';
import { describe, expect, it } from 'vitest';
import { VERIFIED_IMAGE_ALIASES } from '@/lib/media/verified-image-aliases.mjs';

const damagedPublicImages = [
  '/images/pages/nail-tech-hero.webp',
  '/images/pages/barber-hero-main.jpg',
  '/images/healthcare/video-thumbnail-phlebotomy.jpg',
  '/images/healthcare/video-thumbnail-dental-assistant.jpg',
  '/images/healthcare/program-cna-training.jpg',
  '/images/healthcare/program-medical-assistant.jpg',
  '/images/healthcare/program-healthcare-overview.jpg',
  '/images/trades/hero-program-hvac.jpg',
  '/images/heroes/workforce-partner-5.webp',
  '/images/logo-small.png',
  '/images/logo.jpg',
  '/images/clear-path-main-image.jpg',
  '/images/healthcare/healthcare-professional-portrait-1.jpg',
  '/images/healthcare/healthcare-professional-portrait-2.jpg',
  '/images/icon-72.png',
  '/images/icon-192.png',
  '/images/icon-192x192.png',
];

describe('public image delivery', () => {
  it('decodes the enhanced shop interior used by the slideshow', async () => {
    const { data, info } = await sharp('public/images/partners/b-52s/interior-derived-2026.webp')
      .raw()
      .toBuffer({ resolveWithObject: true });
    expect(data.byteLength).toBeGreaterThan(0);
    expect(info.width).toBeGreaterThan(640);
    expect(info.height).toBeGreaterThan(480);
  });
  it('keeps the reviewed B52 slide sharp at desktop density within the photo byte budget', async () => {
    const slide = REVIEWED_HOST_SHOP_MEDIA.find(entry => entry.shops.includes('b-52s-barber-shop'))?.assets[0];
    expect(slide).toBeTruthy();
    const path = `public${slide}`;
    const {data, info} = await sharp(path).raw().toBuffer({resolveWithObject:true});
    expect(data.byteLength).toBeGreaterThan(0);
    // The spacious carousel renders at 560px; retain native source detail for
    // double-density desktop displays and the repository content-photo floor.
    expect(info.width).toBeGreaterThanOrEqual(1200);
    expect(info.height).toBeGreaterThanOrEqual(800);
    expect(statSync(path).size).toBeLessThanOrEqual(100 * 1024);
  });
  it.each(damagedPublicImages)('provides real decodable pixels for %s', async (url) => {
    const destination = VERIFIED_IMAGE_ALIASES[url];
    expect(destination).toBeTruthy();
    const { data, info } = await sharp(`public${destination}`)
      .raw()
      .toBuffer({ resolveWithObject: true });
    expect(data.byteLength).toBeGreaterThan(0);
    expect(info.width).toBeGreaterThan(16);
    expect(info.height).toBeGreaterThan(16);
  });
});
