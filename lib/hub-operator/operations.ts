import 'server-only';

import type { HubOperatorDatabase } from '@/lib/hub-operator/grants';

type Db = HubOperatorDatabase;

const asArray = (value: unknown): string[] => (Array.isArray(value) ? value.filter((item) => typeof item === 'string') : []);
const textOrNull = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value : null);
const numberOrNull = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);

export interface HubRoomRecord {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  capacity: number | null;
  amenities: string[];
  photoUrl: string | null;
  hourlyRateCents: number | null;
  dailyRateCents: number | null;
  isActive: boolean;
  sortOrder: number;
}

export interface HubServiceRecord {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  durationMinutes: number;
  priceCents: number | null;
  isActive: boolean;
  sortOrder: number;
}

export interface HubWindowRecord {
  id: string;
  providerId: string;
  weekday: number;
  startTime: string;
  endTime: string;
  isActive: boolean;
}

export interface HubProviderRecord {
  id: string;
  displayName: string;
  roleLabel: string | null;
  bio: string | null;
  photoUrl: string | null;
  isActive: boolean;
  sortOrder: number;
  serviceIds: string[];
  windows: HubWindowRecord[];
}

export type HubBookingStatus = 'pending_payment' | 'confirmed' | 'cancelled' | 'payment_failed';

export interface HubBookingRecord {
  id: string;
  kind: 'room' | 'service_appointment';
  label: string;
  secondaryLabel: string | null;
  bookerName: string;
  bookerEmail: string;
  bookerPhone: string | null;
  startAt: string;
  endAt: string;
  status: HubBookingStatus;
  totalCents: number;
  paymentReference: string | null;
  paid: boolean;
  createdAt: string;
}

export async function loadHubAdminData(db: Db): Promise<{
  rooms: HubRoomRecord[];
  services: HubServiceRecord[];
  providers: HubProviderRecord[];
  bookings: HubBookingRecord[];
}> {
  const [rooms, services, providers, links, windows, roomBookings, appointments] = await Promise.all([
    db.from('hub_rooms').select('*').order('sort_order').order('name'),
    db.from('hub_services').select('*').order('sort_order').order('name'),
    db.from('hub_providers').select('*').order('sort_order').order('display_name'),
    db.from('hub_provider_services').select('provider_id,service_id'),
    db.from('hub_availability_windows').select('*').order('weekday').order('start_time'),
    db.from('hub_room_bookings').select('*').order('start_at', { ascending: false }).limit(200),
    db.from('hub_service_appointments').select('*').order('start_at', { ascending: false }).limit(200),
  ]);
  const firstError = [rooms, services, providers, links, windows, roomBookings, appointments].find((result) => result.error);
  if (firstError?.error) throw new Error('Hub operator data is unavailable.');

  const roomRows = rooms.data ?? [];
  const serviceRows = services.data ?? [];
  const providerRows = providers.data ?? [];
  const roomById = new Map(roomRows.map((row: any) => [row.id, row.name]));
  const serviceById = new Map(serviceRows.map((row: any) => [row.id, row.name]));
  const providerById = new Map(providerRows.map((row: any) => [row.id, row.display_name]));

  const windowsByProvider = new Map<string, HubWindowRecord[]>();
  for (const row of windows.data ?? []) {
    const record: HubWindowRecord = {
      id: row.id,
      providerId: row.provider_id,
      weekday: row.weekday,
      startTime: String(row.start_time).slice(0, 5),
      endTime: String(row.end_time).slice(0, 5),
      isActive: row.is_active !== false,
    };
    windowsByProvider.set(record.providerId, [...(windowsByProvider.get(record.providerId) ?? []), record]);
  }
  const servicesByProvider = new Map<string, string[]>();
  for (const row of links.data ?? []) {
    servicesByProvider.set(row.provider_id, [...(servicesByProvider.get(row.provider_id) ?? []), row.service_id]);
  }

  const bookings: HubBookingRecord[] = [
    ...(roomBookings.data ?? []).map((row: any) => ({
      id: row.id,
      kind: 'room' as const,
      label: roomById.get(row.room_id) ?? 'Room',
      secondaryLabel: null,
      bookerName: row.booker_name,
      bookerEmail: row.booker_email,
      bookerPhone: row.booker_phone,
      startAt: row.start_at,
      endAt: row.end_at,
      status: row.status,
      totalCents: row.total_cents ?? 0,
      paymentReference: row.payment_reference,
      paid: row.status === 'confirmed' && Boolean(row.payment_reference),
      createdAt: row.created_at,
    })),
    ...(appointments.data ?? []).map((row: any) => ({
      id: row.id,
      kind: 'service_appointment' as const,
      label: serviceById.get(row.service_id) ?? 'Service',
      secondaryLabel: providerById.get(row.provider_id) ?? null,
      bookerName: row.client_name,
      bookerEmail: row.client_email,
      bookerPhone: row.client_phone,
      startAt: row.start_at,
      endAt: row.end_at,
      status: row.status,
      totalCents: row.total_cents ?? 0,
      paymentReference: row.payment_reference,
      paid: row.status === 'confirmed' && Boolean(row.payment_reference),
      createdAt: row.created_at,
    })),
  ].sort((a, b) => new Date(b.startAt).getTime() - new Date(a.startAt).getTime());

  return {
    rooms: roomRows.map((row: any) => ({
      id: row.id,
      slug: row.slug,
      name: row.name,
      description: row.description,
      capacity: row.capacity,
      amenities: asArray(row.amenities),
      photoUrl: row.photo_url,
      hourlyRateCents: row.hourly_rate_cents,
      dailyRateCents: row.daily_rate_cents,
      isActive: row.is_active !== false,
      sortOrder: row.sort_order ?? 0,
    })),
    services: serviceRows.map((row: any) => ({
      id: row.id,
      slug: row.slug,
      name: row.name,
      description: row.description,
      durationMinutes: row.duration_minutes,
      priceCents: row.price_cents,
      isActive: row.is_active !== false,
      sortOrder: row.sort_order ?? 0,
    })),
    providers: providerRows.map((row: any) => ({
      id: row.id,
      displayName: row.display_name,
      roleLabel: row.role_label,
      bio: row.bio,
      photoUrl: row.photo_url,
      isActive: row.is_active !== false,
      sortOrder: row.sort_order ?? 0,
      serviceIds: servicesByProvider.get(row.id) ?? [],
      windows: windowsByProvider.get(row.id) ?? [],
    })),
    bookings,
  };
}

export interface OperatorApplication {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  location: string | null;
  program: string | null;
  status: string;
  source: string | null;
  type: string | null;
  fundingStatus: string | null;
  fundingPathway: string | null;
  nextStep: string | null;
  nextStepDueDate: string | null;
  supportNotes: string | null;
  reviewNotes: string | null;
  createdAt: string;
  updatedAt: string | null;
}

export async function loadOperatorApplications(db: Db, limit = 100): Promise<OperatorApplication[]> {
  const { data, error } = await db
    .from('applications')
    .select('id,first_name,last_name,full_name,email,phone,city,state,zip,program_interest,program_name,program_slug,status,source,type,funding_type,funding_status,funding_source,requested_funding_source,recommended_funding_source,next_step,next_step_due_date,support_notes,review_notes,created_at,updated_at')
    .order('created_at', { ascending: false })
    .limit(limit);
  if (error) throw new Error('Applications are unavailable.');
  return (data ?? []).map((row: any) => ({
    id: row.id,
    name: [row.first_name, row.last_name].filter(Boolean).join(' ') || row.full_name || 'Applicant',
    email: row.email,
    phone: row.phone,
    location: [row.city, row.state, row.zip].filter(Boolean).join(', ') || null,
    program: row.program_interest || row.program_name || row.program_slug,
    status: row.status,
    source: row.source,
    type: row.type,
    fundingStatus: row.funding_status || row.funding_type || null,
    fundingPathway: row.recommended_funding_source || row.requested_funding_source || row.funding_source || null,
    nextStep: row.next_step,
    nextStepDueDate: row.next_step_due_date,
    supportNotes: row.support_notes,
    reviewNotes: row.review_notes,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }));
}

export interface OperatorVoucherEvent {
  id: string;
  studentName: string;
  studentEmail: string | null;
  programName: string | null;
  voucherApprovedAt: string;
  agreementSigned: boolean;
  startDate: string | null;
  endDate: string | null;
  status: string | null;
  fundingLabel: string | null;
}

export async function loadOperatorVoucherEvents(db: Db, limit = 100): Promise<OperatorVoucherEvent[]> {
  const { data, error } = await db
    .from('program_enrollments')
    .select('id,full_name,email,program_id,status,agreement_signed,voucher_issued_date,student_start_date,training_start_date,training_end_date,expected_end_date,completion_date,funding_source,funding_pathway')
    .not('voucher_issued_date', 'is', null)
    .order('voucher_issued_date', { ascending: false })
    .limit(limit);
  if (error) throw new Error('Voucher events are unavailable.');
  const programIds = [...new Set((data ?? []).map((row: any) => row.program_id).filter(Boolean))];
  const programNames = new Map<string, string>();
  if (programIds.length) {
    const { data: programs } = await db.from('programs').select('id,title,slug').in('id', programIds);
    for (const program of programs ?? []) programNames.set(program.id, program.title || program.slug);
  }
  return (data ?? []).map((row: any) => ({
    id: row.id,
    studentName: row.full_name || row.email || 'Student',
    studentEmail: row.email,
    programName: row.program_id ? programNames.get(row.program_id) ?? null : null,
    voucherApprovedAt: row.voucher_issued_date,
    agreementSigned: row.agreement_signed === true,
    startDate: row.student_start_date || row.training_start_date,
    endDate: row.training_end_date || row.expected_end_date || row.completion_date,
    status: row.status,
    fundingLabel: row.funding_pathway || row.funding_source,
  }));
}

export interface OperatorHolder {
  id: string;
  name: string;
  contactName: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
  status: string | null;
  mouSigned: boolean;
  mouStatus: string | null;
  approvedAt: string | null;
  usesInternalLms: boolean;
  enrollments: number;
  activeEnrollments: number;
  completedEnrollments: number;
  averageProgress: number | null;
  totalHours: number;
  checklistDone: number;
  checklistTotal: number;
  latestChecklistWeek: string | null;
  milestonesDone: number;
  milestonesTotal: number;
  progressReports: number;
  latestProgressReportAt: string | null;
  syllabi: number;
  syllabiUploaded: number;
}

export async function loadOperatorHolders(db: Db): Promise<OperatorHolder[]> {
  const [holders, enrollments, checklists, milestones, reports, syllabi] = await Promise.all([
    db.from('program_holders').select('id,organization_name,name,contact_name,contact_email,contact_phone,status,mou_signed,mou_status,approved_at,is_using_internal_lms,user_id').order('organization_name'),
    db.from('program_enrollments').select('program_holder_id,status,progress_percent,progress_percentage,total_hours_completed').not('program_holder_id', 'is', null).limit(2000),
    db.from('instructor_weekly_checklist_items').select('program_holder_id,done,week_start').order('week_start', { ascending: false }).limit(2000),
    db.from('student_milestones').select('program_holder_id,completed').limit(2000),
    db.from('instructor_progress_reports').select('instructor_id,created_at').order('created_at', { ascending: false }).limit(2000),
    db.from('program_holder_courses').select('program_holder_id,custom_syllabus_uploaded_at,custom_syllabus_path').limit(2000),
  ]);
  if (holders.error) throw new Error('Program holders are unavailable.');

  const byHolder = new Map<string, any[]>();
  for (const row of enrollments.data ?? []) byHolder.set(row.program_holder_id, [...(byHolder.get(row.program_holder_id) ?? []), row]);
  const checklistByHolder = new Map<string, any[]>();
  for (const row of checklists.data ?? []) checklistByHolder.set(row.program_holder_id, [...(checklistByHolder.get(row.program_holder_id) ?? []), row]);
  const milestonesByHolder = new Map<string, any[]>();
  for (const row of milestones.data ?? []) milestonesByHolder.set(row.program_holder_id, [...(milestonesByHolder.get(row.program_holder_id) ?? []), row]);
  const syllabiByHolder = new Map<string, any[]>();
  for (const row of syllabi.data ?? []) syllabiByHolder.set(row.program_holder_id, [...(syllabiByHolder.get(row.program_holder_id) ?? []), row]);
  const reportsByInstructor = new Map<string, any[]>();
  for (const row of reports.data ?? []) reportsByInstructor.set(row.instructor_id, [...(reportsByInstructor.get(row.instructor_id) ?? []), row]);

  return (holders.data ?? []).map((holder: any) => {
    const rows = byHolder.get(holder.id) ?? [];
    const progress = rows.map((row) => numberOrNull(row.progress_percent) ?? numberOrNull(row.progress_percentage)).filter((value): value is number => value !== null);
    const checklist = checklistByHolder.get(holder.id) ?? [];
    const holderMilestones = milestonesByHolder.get(holder.id) ?? [];
    const holderReports = holder.user_id ? reportsByInstructor.get(holder.user_id) ?? [] : [];
    const holderSyllabi = syllabiByHolder.get(holder.id) ?? [];
    return {
      id: holder.id,
      name: holder.organization_name || holder.name || 'Program holder',
      contactName: holder.contact_name,
      contactEmail: holder.contact_email,
      contactPhone: holder.contact_phone,
      status: holder.status,
      mouSigned: holder.mou_signed === true,
      mouStatus: holder.mou_status,
      approvedAt: holder.approved_at,
      usesInternalLms: holder.is_using_internal_lms === true,
      enrollments: rows.length,
      activeEnrollments: rows.filter((row) => row.status === 'active').length,
      completedEnrollments: rows.filter((row) => row.status === 'completed').length,
      averageProgress: progress.length ? Math.round((progress.reduce((sum, value) => sum + value, 0) / progress.length) * 10) / 10 : null,
      totalHours: rows.reduce((sum, row) => sum + (numberOrNull(row.total_hours_completed) ?? 0), 0),
      checklistDone: checklist.filter((row) => row.done === true).length,
      checklistTotal: checklist.length,
      latestChecklistWeek: checklist[0]?.week_start ?? null,
      milestonesDone: holderMilestones.filter((row) => row.completed === true).length,
      milestonesTotal: holderMilestones.length,
      progressReports: holderReports.length,
      latestProgressReportAt: holderReports[0]?.created_at ?? null,
      syllabi: holderSyllabi.length,
      syllabiUploaded: holderSyllabi.filter((row) => row.custom_syllabus_uploaded_at || row.custom_syllabus_path).length,
    };
  });
}

export interface OperatorStudent {
  id: string;
  name: string;
  email: string | null;
  status: string | null;
  programName: string | null;
  progress: number | null;
  hours: number | null;
  startDate: string | null;
  endDate: string | null;
  nextRequiredAction: string | null;
  scope: 'holder' | 'assigned';
}

export async function loadOperatorStudents(db: Db, operatorUserId: string): Promise<OperatorStudent[]> {
  const { data: holderRows } = await db.from('program_holders').select('id').eq('user_id', operatorUserId);
  const holderIds = (holderRows ?? []).map((row: any) => row.id);
  const fields = 'id,full_name,email,status,program_id,progress_percent,progress_percentage,total_hours_completed,student_start_date,start_date,training_start_date,training_end_date,expected_end_date,next_required_action,program_holder_id,assigned_staff_id';
  const [holderEnrollments, assignedEnrollments] = await Promise.all([
    holderIds.length ? db.from('program_enrollments').select(fields).in('program_holder_id', holderIds).order('created_at', { ascending: false }).limit(200) : Promise.resolve({ data: [], error: null }),
    db.from('program_enrollments').select(fields).eq('assigned_staff_id', operatorUserId).order('created_at', { ascending: false }).limit(200),
  ]);
  if (holderEnrollments.error || assignedEnrollments.error) throw new Error('Students are unavailable.');
  const merged = new Map<string, { row: any; scope: 'holder' | 'assigned' }>();
  for (const row of assignedEnrollments.data ?? []) merged.set(row.id, { row, scope: 'assigned' });
  for (const row of holderEnrollments.data ?? []) merged.set(row.id, { row, scope: 'holder' });
  const programIds = [...new Set([...merged.values()].map(({ row }) => row.program_id).filter(Boolean))];
  const programNames = new Map<string, string>();
  if (programIds.length) {
    const { data: programs } = await db.from('programs').select('id,title,slug').in('id', programIds);
    for (const program of programs ?? []) programNames.set(program.id, program.title || program.slug);
  }
  return [...merged.values()].map(({ row, scope }) => ({
    id: row.id,
    name: row.full_name || row.email || 'Student',
    email: row.email,
    status: row.status,
    programName: row.program_id ? programNames.get(row.program_id) ?? null : null,
    progress: numberOrNull(row.progress_percent) ?? numberOrNull(row.progress_percentage),
    hours: numberOrNull(row.total_hours_completed),
    startDate: row.student_start_date || row.start_date || row.training_start_date,
    endDate: row.training_end_date || row.expected_end_date,
    nextRequiredAction: row.next_required_action,
    scope,
  }));
}

export interface OperatorSite {
  id: string;
  ownerUserId: string | null;
  subdomain: string | null;
  siteName: string | null;
  status: string | null;
  isPublished: boolean;
  updatedAt: string | null;
  publicUrl: string | null;
  editorUrl: string;
  leads: number;
  newLeads: number;
  latestLeadAt: string | null;
  events: number;
  latestEventAt: string | null;
}

export async function loadOperatorSites(db: Db): Promise<OperatorSite[]> {
  const [sites, publications, leads, events] = await Promise.all([
    db.from('user_websites').select('id,user_id,subdomain,site_name,status,is_published,updated_at').order('updated_at', { ascending: false }).limit(200),
    db.from('website_publications').select('website_id,subdomain'),
    db.from('tenant_site_leads').select('website_id,status,created_at').order('created_at', { ascending: false }).limit(2000),
    db.from('tenant_site_events').select('website_id,created_at').order('created_at', { ascending: false }).limit(2000),
  ]);
  if (sites.error) throw new Error('Tenant sites are unavailable.');
  const publishedByWebsite = new Map((publications.data ?? []).map((row: any) => [row.website_id, row.subdomain]));
  const leadsByWebsite = new Map<string, any[]>();
  for (const row of leads.data ?? []) leadsByWebsite.set(row.website_id, [...(leadsByWebsite.get(row.website_id) ?? []), row]);
  const eventsByWebsite = new Map<string, any[]>();
  for (const row of events.data ?? []) eventsByWebsite.set(row.website_id, [...(eventsByWebsite.get(row.website_id) ?? []), row]);
  return (sites.data ?? []).map((site: any) => {
    const publishedSubdomain = publishedByWebsite.get(site.id) ?? null;
    const siteLeads = leadsByWebsite.get(site.id) ?? [];
    const siteEvents = eventsByWebsite.get(site.id) ?? [];
    return {
      id: site.id,
      ownerUserId: site.user_id,
      subdomain: publishedSubdomain || site.subdomain,
      siteName: site.site_name,
      status: site.status,
      isPublished: site.is_published === true && Boolean(publishedSubdomain),
      updatedAt: site.updated_at,
      publicUrl: publishedSubdomain ? `https://${publishedSubdomain}.elevateforhumanity.org` : null,
      editorUrl: `https://www.elevateforhumanity.org/apps/website-builder/edit/${site.id}`,
      leads: siteLeads.length,
      newLeads: siteLeads.filter((lead) => lead.status === 'new').length,
      latestLeadAt: siteLeads[0]?.created_at ?? null,
      events: siteEvents.length,
      latestEventAt: siteEvents[0]?.created_at ?? null,
    };
  });
}

export interface OperatorOwnWebsite {
  site: OperatorSite | null;
  leads: {
    id: string;
    name: string;
    email: string;
    phone: string | null;
    message: string;
    sourcePath: string;
    status: string;
    createdAt: string;
  }[];
  events: number;
  pageViews: number;
  leadSubmissions: number;
}

export async function loadOperatorOwnWebsite(db: Db, operatorUserId: string): Promise<OperatorOwnWebsite> {
  const sites = await loadOperatorSites(db);
  const site = sites.find((candidate) => candidate.ownerUserId === operatorUserId) ?? null;
  if (!site) return { site: null, leads: [], events: 0, pageViews: 0, leadSubmissions: 0 };
  const [leadRows, eventRows] = await Promise.all([
    db.from('tenant_site_leads').select('id,name,email,phone,message,source_path,status,created_at').eq('website_id', site.id).order('created_at', { ascending: false }).limit(100),
    db.from('tenant_site_events').select('event_name').eq('website_id', site.id).limit(2000),
  ]);
  const events = eventRows.data ?? [];
  return {
    site,
    leads: (leadRows.data ?? []).map((row: any) => ({
      id: row.id,
      name: row.name,
      email: row.email,
      phone: row.phone,
      message: row.message,
      sourcePath: row.source_path,
      status: row.status,
      createdAt: row.created_at,
    })),
    events: events.length,
    pageViews: events.filter((row: any) => ['page_view', 'pageview', 'view'].includes(row.event_name)).length,
    leadSubmissions: events.filter((row: any) => row.event_name === 'lead_submitted').length,
  };
}

/**
 * The hub operator of record (Paul McIntosh). His profile email is the
 * same identifier the dashboard migration seeds his grants by; admin-side
 * screens (grant management, hub-site provisioning) resolve him through
 * this lookup when no explicit operator is named.
 */
export const HUB_OPERATOR_EMAIL = 'pmcintosh0687@gmail.com';

export async function findHubOperatorId(db: Db): Promise<string | null> {
  const { data } = await db
    .from('profiles')
    .select('id')
    .eq('email', HUB_OPERATOR_EMAIL)
    .maybeSingle();
  return data?.id ?? null;
}

export function slugifyOperatorValue(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}

export function paidStatusForBooking(booking: HubBookingRecord): string {
  if (booking.status === 'confirmed') return booking.totalCents === 0 ? 'Confirmed — no payment required' : 'Confirmed / paid';
  if (booking.status === 'pending_payment') return 'Awaiting payment';
  if (booking.status === 'payment_failed') return 'Payment failed';
  return 'Cancelled';
}
