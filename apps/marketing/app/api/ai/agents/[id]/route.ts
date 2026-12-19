import { NextRequest, NextResponse } from 'next/server';
import { AI_LANES } from '@/lib/ai/lanes';

const ALIASES: Record<string, string> = {
  paris: 'PARIS', pars: 'PARIS', ellie: 'ELLIE', lizzy: 'LIZZY', zora: 'ZORA', zura: 'ZORA',
};

export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const type = ALIASES[id.toLowerCase().replace(/^agent-/, '')];
  const agent = AI_LANES.find((lane) => lane.type === type);
  if (!agent) {
    return NextResponse.json(
      { error: 'Agent not found', detail: 'Lanes are PARIS, ELLIE, LIZZY, ZORA. There is no ROUTER service.' },
      { status: 404 },
    );
  }
  // Each lane returns its OWN identity — asking for ELLIE no longer
  // silently returns PARIS.
  return NextResponse.json({
    agent,
    health: { status: 'unverified', message: 'Availability requires durable execution evidence.' },
  });
}

// Changing an in-memory registry flag cannot start, stop, or repair an AI lane.
export async function POST() {
  return NextResponse.json(
    { error: 'Synthetic agent status updates are not supported. Use the authenticated lane workflow controls.' },
    { status: 405, headers: { Allow: 'GET' } },
  );
}
