// Admin same-origin alias of the canonical handler in apps/lms/app/api/wioa/iep/[id]/route.
// The Admin UI fetches this path relative to the Admin deployment, where the
// owning app's route does not exist; delegate instead of duplicating logic.
// Auth/rate-limit/audit behavior is the canonical handler's, unchanged.
import { GET as _GET, POST as _POST, PUT as _PUT } from '@/apps/lms/app/api/wioa/iep/[id]/route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export const GET = _GET;
export const POST = _POST;
export const PUT = _PUT;
