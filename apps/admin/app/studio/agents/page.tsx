import { Metadata } from 'next';
import AgentsClient from './AgentsClient';
import AgentRosterPanel from '@/components/studio/AgentRosterPanel';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'AI Agents | Dev Studio' };

export default function AgentsPage() {
  return (
    <>
      <AgentRosterPanel />
      <AgentsClient />
    </>
  );
}
