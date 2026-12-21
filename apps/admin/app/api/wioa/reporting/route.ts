// Admin same-origin alias of the canonical handler in apps/lms/app/api/wioa/reporting/route.
// The Admin UI fetches this path relative to the Admin deployment, where the
// owning app's route does not exist; delegate instead of duplicating logic.
// Auth/rate-limit/audit behavior is the canonical handler's, unchanged.
import { GET as _GET } from '@/apps/lms/app/api/wioa/reporting/route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export const GET = _GET;
