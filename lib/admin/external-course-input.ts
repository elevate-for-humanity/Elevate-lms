import { z } from 'zod';
import { NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';

// Stored optional text may be null. Never default omitted PATCH fields or
// send a stale full record over a newer version.
const offering = z.object({
  partner_name: z.string().trim().min(1, 'Partner name required'),
  title: z.string().trim().min(1, 'Title required'),
  external_url: z.string().trim().url().regex(/^https?:\/\//i, 'An HTTP or HTTPS URL is required'),
  description: z.string().nullable(),
  duration_display: z.string().nullable(),
  credential_type: z.string().nullable(),
  credential_name: z.string().nullable(),
  enrollment_instructions: z.string().nullable(),
  opens_in_new_tab: z.boolean(),
  is_required: z.boolean(),
  sort_order: z.number().int().min(0),
  manual_completion_enabled: z.boolean(),
  competency_area: z.string().trim().nullable(),
  cost_cents: z.number().int().min(0).max(2147483647),
  payer_rule: z.enum(['sponsored', 'always_student', 'always_elevate']),
});

export const ExternalCourseSchema = offering.partial().required({
  partner_name: true, title: true, external_url: true, cost_cents: true, payer_rule: true,
});
export const PatchSchema = offering.partial().extend({is_active: z.boolean().optional()})
  .refine(value => Object.keys(value).length > 0, 'A course field is required');

export async function checkExternalCompetency(db: SupabaseClient, competency: string | null | undefined) {
  if (!competency) return null;
  const { data, error } = await db.from('credential_registry')
    .select('id, name, abbreviation, competency_area')
    .eq('proctor_authority', 'elevate').eq('competency_area', competency).eq('is_active', true).limit(1);
  if (error || !data) return NextResponse.json({ error: 'Credential lookup failed' }, { status: 503 });
  const conflict = data[0];
  if (!conflict) return null;
  return NextResponse.json({
    error: `Elevate holds proctor authority for "${conflict.name}" (${conflict.abbreviation}) in the "${competency}" competency area. Attach an internal LMS course instead of an external partner link for this credential.`,
    conflict_credential: conflict,
  }, { status: 409 });
}
