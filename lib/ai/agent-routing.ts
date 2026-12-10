/**
 * Chat-surface routing truth table.
 *
 * Every chat surface in the product that names an agent (Paris / Ellie /
 * Lizzy / Zora) is registered here with the endpoint it actually calls and
 * the engine that actually answers. A surface whose visible label names an
 * agent MUST resolve to that agent's engine — labels are a contract, not
 * decoration.
 *
 * Item 2 (PARIS unification, Dec 7, 2026) established this table after the
 * audit found the Dev Studio chat labeled "Ellie" was answered by Paris:
 * the unified Studio surface now routes operations messages to Ellie's
 * governed executor (/api/admin/ai-assistant) and platform/engineering
 * messages to Paris (/api/admin/dev-studio/chat), and stamps each message
 * with the agent that actually answered it.
 *
 * The routing-truth test (tests/unit/ellie-student-side-labels.test.ts)
 * fails if any named-agent surface below resolves to a different engine.
 */

export type ChatEngineId = 'PARIS' | 'ELLIE' | 'LIZZY' | 'ZORA' | 'AI_INSTRUCTOR' | 'GENERIC';

export interface ChatSurfaceRoute {
  /** Stable surface identifier used by tests and audits. */
  surface: string;
  /** The name the user sees on the surface, or null when the surface is unnamed. */
  label: string | null;
  /** The agent the label promises, when the label names one of the four agents. */
  namedAgent: 'PARIS' | 'ELLIE' | 'LIZZY' | 'ZORA' | null;
  /** API endpoint the surface posts chat messages to. */
  endpoint: string;
  /** Engine that actually produces the reply for a message on this surface. */
  engine: ChatEngineId;
  /** Where the surface lives in the repo. */
  component: string;
}

export const CHAT_SURFACE_ROUTING: readonly ChatSurfaceRoute[] = [
  {
    surface: 'admin-ellie-assistant',
    label: 'Ellie',
    namedAgent: 'ELLIE',
    endpoint: '/api/admin/ai-assistant',
    engine: 'ELLIE',
    component: 'components/studio/AIChat.tsx (ellieMode)',
  },
  {
    surface: 'student-ellie',
    label: 'Ellie',
    namedAgent: 'ELLIE',
    endpoint: '/api/learner/ellie',
    engine: 'ELLIE',
    component: 'components/student/StudentEllieChat.tsx',
  },
  {
    surface: 'dev-studio-unified-ellie-ops',
    label: 'Ellie',
    namedAgent: 'ELLIE',
    endpoint: '/api/admin/ai-assistant',
    engine: 'ELLIE',
    component: 'components/studio/UnifiedEllieChat.tsx (route=ops)',
  },
  {
    surface: 'dev-studio-unified-paris-platform',
    label: 'PARIS',
    namedAgent: 'PARIS',
    endpoint: '/api/admin/dev-studio/chat',
    engine: 'PARIS',
    component: 'components/studio/UnifiedEllieChat.tsx (route=platform/command)',
  },
  {
    surface: 'dev-studio-chat',
    label: 'PARIS',
    namedAgent: 'PARIS',
    endpoint: '/api/admin/dev-studio/chat',
    engine: 'PARIS',
    component: 'components/studio/panels/AIPanel.tsx, lib/studio/agent.ts',
  },
  {
    surface: 'learner-paris-chat',
    label: 'PARIS',
    namedAgent: 'PARIS',
    endpoint: '/api/ai-chat',
    engine: 'PARIS',
    component: 'components/paris/ParisChat.tsx',
  },
  {
    surface: 'public-paris-chat',
    label: 'PARIS',
    namedAgent: 'PARIS',
    endpoint: '/api/ai-chat',
    engine: 'PARIS',
    component: 'components/chat/SuperChatWidget.tsx',
  },
  {
    surface: 'student-ai-instructor',
    label: 'AI Instructor',
    namedAgent: null,
    endpoint: '/api/ai/chat',
    engine: 'AI_INSTRUCTOR',
    component: 'components/student/AIChatPanel.tsx',
  },
  {
    surface: 'commercial-agent-chat',
    label: null,
    namedAgent: null,
    endpoint: '/api/platform/agent-chat',
    engine: 'GENERIC',
    component: 'lib/platform/handle-commercial-agent-chat.ts',
  },
] as const;

export function getChatSurfaceRoute(surface: string): ChatSurfaceRoute | undefined {
  return CHAT_SURFACE_ROUTING.find((entry) => entry.surface === surface);
}

/**
 * Surfaces whose label names one of the four agents but whose engine is a
 * different agent. Must always be empty — the routing-truth test enforces it.
 */
export function findLabelEngineMismatches(): ChatSurfaceRoute[] {
  return CHAT_SURFACE_ROUTING.filter(
    (entry) => entry.namedAgent !== null && entry.engine !== entry.namedAgent,
  );
}
