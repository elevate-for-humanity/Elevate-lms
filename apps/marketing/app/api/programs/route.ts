// PUBLIC ROUTE: public programs catalog
import { createPublicClient } from '@/lib/supabase/public';
import { NextResponse } from 'next/server';
import { logger } from '@/lib/logger';
import { sanitizeSearchInput } from '@/lib/utils';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { withApiAudit } from '@/lib/audit/withApiAudit';
export const runtime = 'nodejs';
export const maxDuration = 60;

export const dynamic = 'force-dynamic';

async function _GET(request: Request) {
  try {
    const rateLimited = await applyRateLimit(request, 'api');
    if (rateLimited) return rateLimited;

    const db = createPublicClient();

    const { searchParams } = new URL(request.url);
    const category = searchParams.get('category');
    const search = searchParams.get('search');

    // Public projection only: full rows expose internal billing, tenant
    // and review fields that must never leave the server. Inactive
    // programs are not public catalog entries either.
    let query = db
      .from('programs')
      .select(
        'id,slug,name,title,category,description,full_description,short_description,excerpt,blurb,' +
          'estimated_weeks,estimated_hours,duration_weeks,total_hours,training_hours,required_hours,' +
          'funding_tags,funding_pathways,funding_eligibility,funding_eligible,is_free,' +
          'what_you_learn,day_in_life,salary_min,salary_max,credential_type,credential_name,credential,' +
          'employers,delivery_method,delivery_mode,delivery_model,prerequisites,career_outcomes,' +
          'industry_demand,image_url,hero_image_url,hero_image,icon_url,cover_image_url,cover_url,featured,' +
          'wioa_approved,dol_registered,etpl_listed,placement_rate,completion_rate,' +
          'total_cost,toolkit_cost,credentialing_cost,tuition,price,cip_code,soc_code,occupation_code,' +
          'partner_name,published,requires_license,license_type,status,code,requirements,' +
          'availability_status,next_start_date,next_cohort_date,enrollment_deadline,funding_cycle,' +
          'is_apprenticeship,requires_employer_match,accreditation_body,accreditation_status,' +
          'required_skills,schedule,track,type,display_order,enrollment_type,external_enrollment_url,' +
          'has_lms_course,hero_headline,hero_subheadline,length_weeks,certificate_title,funding,outcomes,' +
          'credentials_list,learning_objectives,certification_awarded,enrollment_state,waitlist_enabled,' +
          'program_type,duration_hours,is_active',
      )
      .eq('is_active', true)
      .order('name');

    // Filter by category
    if (category) {
      const sanitizedCategory = sanitizeSearchInput(category);
      query = query.ilike('category', `%${sanitizedCategory}%`);
    }

    // Filter by search term
    if (search) {
      const sanitizedSearch = sanitizeSearchInput(search);
      query = query.or(
        `name.ilike.%${sanitizedSearch}%,description.ilike.%${sanitizedSearch}%,slug.ilike.%${sanitizedSearch}%`,
      );
    }

    const { data: programs, error } = await query;

    if (error) {
      logger.error('Error fetching programs from database:', error);
      return NextResponse.json(
        { status: 'error', error: 'Failed to fetch programs' },
        { status: 500 },
      );
    }

    return NextResponse.json(
      {
        status: 'success',
        count: programs?.length || 0,
        programs: programs || [],
      },
      { headers: { 'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=300' } },
    );
  } catch (error) {
    logger.error('Error in programs API:', error);
    return NextResponse.json(
      { status: 'error', error: 'Failed to fetch programs' },
      { status: 500 },
    );
  }
}
export const GET = withApiAudit('/api/programs', _GET);
