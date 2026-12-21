import { NextResponse } from 'next/server';
import { AI_LANES } from '@/lib/ai/lanes';

export async function GET() {
  return NextResponse.json({
    agents: AI_LANES,
    summary: { total: AI_LANES.length, health: 'Requires live execution evidence' },
  });
}
