/**
 * Real public-content reads for the marketing pages that used to render
 * hardcoded arrays as if they were live data (shell audit M3, 2026-12-12):
 * partner directory, testimonials, webinars, video library.
 *
 * Every reader returns [] when the table is empty or unreachable — pages
 * render an honest empty state. Nothing here invents a partner, a quote,
 * a webinar, or a view count.
 */
import { createPublicClient } from '@/lib/supabase/public';
import { isQaFixtureIdentity } from '@/lib/qa/is-qa-e2e-identity';
import { logger } from '@/lib/logger';

export interface PartnerListing {
  id: string;
  name: string;
  partner_type: string | null;
  description: string | null;
  logo_url: string | null;
  website_url: string | null;
  contact_name: string | null;
  contact_email: string | null;
  featured: boolean | null;
}

export async function getPartnerListings(): Promise<PartnerListing[]> {
  try {
    const db = createPublicClient();
    const { data, error } = await db
      .from('partners')
      .select('id, name, partner_type, description, logo_url, website_url, contact_name, contact_email, featured')
      .eq('is_active', true)
      .order('featured', { ascending: false })
      .order('display_order', { ascending: true })
      .order('name', { ascending: true })
      .limit(200);
    if (error) throw error;
    // Same QA-identity filtering the host-shop public loader applies
    // (lib/programs/host-shops.ts): QA fixtures and reserved-domain
    // placeholder identities are filtered from the public directory.
    // Records are never deleted — only kept off the public surface.
    return ((data ?? []) as PartnerListing[]).filter(
      (partner) => !isQaFixtureIdentity([partner.name, partner.contact_email, partner.website_url]),
    );
  } catch (error) {
    logger.error('[public-content] partners read failed', {
      error: error instanceof Error ? error.message : String(error),
    });
    return [];
  }
}

export interface PublishedTestimonial {
  id: string;
  quote: string;
  name: string;
  role: string | null;
  program: string | null;
}

export async function getPublishedTestimonials(limit = 24): Promise<PublishedTestimonial[]> {
  try {
    const db = createPublicClient();
    const { data, error } = await db
      .from('testimonials')
      .select('id, quote, name, role, program')
      .eq('published', true)
      .order('featured', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(limit);
    if (error) throw error;
    return (data ?? []) as PublishedTestimonial[];
  } catch (error) {
    logger.error('[public-content] testimonials read failed', {
      error: error instanceof Error ? error.message : String(error),
    });
    return [];
  }
}

export interface PublicWebinar {
  id: string;
  title: string;
  description: string | null;
  host_name: string | null;
  host_title: string | null;
  scheduled_at: string | null;
  duration_minutes: number | null;
  registration_url: string | null;
  recording_url: string | null;
  status: string;
  tags: string[] | null;
}

export async function getWebinars(): Promise<{ upcoming: PublicWebinar[]; past: PublicWebinar[] }> {
  try {
    const db = createPublicClient();
    const { data, error } = await db
      .from('webinars')
      .select('id, title, description, host_name, host_title, scheduled_at, duration_minutes, registration_url, recording_url, status, tags')
      .eq('is_public', true)
      .neq('status', 'cancelled')
      .order('scheduled_at', { ascending: true })
      .limit(100);
    if (error) throw error;
    const rows = (data ?? []) as PublicWebinar[];
    const now = Date.now();
    const upcoming = rows.filter(
      (w) => w.status !== 'completed' && (!w.scheduled_at || new Date(w.scheduled_at).getTime() >= now),
    );
    const past = rows
      .filter((w) => w.status === 'completed' || (w.scheduled_at && new Date(w.scheduled_at).getTime() < now))
      .reverse();
    return { upcoming, past };
  } catch (error) {
    logger.error('[public-content] webinars read failed', {
      error: error instanceof Error ? error.message : String(error),
    });
    return { upcoming: [], past: [] };
  }
}

export interface PublicVideo {
  id: string;
  title: string | null;
  description: string | null;
  url: string | null;
  video_url: string | null;
  thumbnail_url: string | null;
  duration_seconds: number | null;
  category: string | null;
}

export async function getPublishedVideos(): Promise<PublicVideo[]> {
  try {
    const db = createPublicClient();
    const { data, error } = await db
      .from('videos')
      .select('id, title, description, url, video_url, thumbnail_url, duration_seconds, category')
      .eq('published', true)
      .order('created_at', { ascending: false })
      .limit(100);
    if (error) throw error;
    return ((data ?? []) as PublicVideo[]).filter((v) => v.video_url || v.url);
  } catch (error) {
    logger.error('[public-content] videos read failed', {
      error: error instanceof Error ? error.message : String(error),
    });
    return [];
  }
}
