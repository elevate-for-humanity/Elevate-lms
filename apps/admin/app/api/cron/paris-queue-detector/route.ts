import {NextRequest, NextResponse} from 'next/server';
import {runParisQueueDetector} from '@/lib/ai/runtime/paris-queue-detector';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/**
 * PARIS queue detector (owner directive, Dec 26, 2026): the standing
 * self-starting claimer/worker. cron-scheduler's queue-processors job
 * fires this route every 5 minutes under the platform's own scheduler
 * identity (CRON_SECRET, the same identity every /api/cron route
 * accepts). Each pass detects unclaimed work, fires the in-process
 * claim itself, works phase leases, reconciles run labels to phase
 * reality, and writes the outcome to the paris_queue_detector_events
 * ledger. Ledger only — no owner notifications.
 */
async function handle(request: NextRequest) {
 const cronSecret = process.env.CRON_SECRET;
 if (!cronSecret || request.headers.get('authorization') !== `Bearer ${cronSecret}`) {
  return NextResponse.json({error: 'Unauthorized'}, {status: 401});
 }
 try {
  const result = await runParisQueueDetector();
  return NextResponse.json({ok: true, ...result});
 } catch (error) {
  console.error('[PARIS] queue detector failed', String((error as Error)?.message ?? error).slice(0, 300));
  return NextResponse.json({ok: false, errorCode: String((error as Error)?.message ?? 'DETECTOR_FAILED').slice(0, 160)}, {status: 500});
 }
}

export async function POST(request: NextRequest) { return handle(request); }
export async function GET(request: NextRequest) { return handle(request); }
