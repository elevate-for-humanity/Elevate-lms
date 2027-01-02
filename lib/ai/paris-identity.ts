/** One platform identity. Historical names remain compatibility/capability IDs. */
export const PARIS_IDENTITY = {
  name: 'PARIS',
  capabilities: ['admissions', 'instruction', 'operations', 'compliance', 'engineering', 'supervision'] as const,
  combinedFrom: ['PARIS', 'ELLIE', 'LIZZY', 'ZORA'] as const,
};

export type ParisCapabilityRole = typeof PARIS_IDENTITY.combinedFrom[number];

/**
 * Registry surface slugs for the one PARIS identity (persona split,
 * Jan 2, 2027 — migration 20270102030000): PARIS serves two surfaces
 * from two ai_agents rows. 'paris' is the public guide surface;
 * 'paris-engineering' is the privileged engineering orchestration
 * surface. Both are the same combined identity and dispatch the PARIS
 * capability — the split is about accountable identity per surface,
 * not about fragmenting the capability set.
 */
export const PARIS_SURFACE_SLUGS = {
  publicGuide: 'paris',
  engineering: 'paris-engineering',
} as const;

const PARIS_SURFACE_CAPABILITY: Readonly<Record<string, ParisCapabilityRole>> = {
  [PARIS_SURFACE_SLUGS.engineering]: 'PARIS',
};

export function parisCapabilityRole(value: unknown): ParisCapabilityRole | undefined {
  if (typeof value !== 'string') return undefined;
  const surface = PARIS_SURFACE_CAPABILITY[value.toLowerCase()];
  if (surface) return surface;
  return PARIS_IDENTITY.combinedFrom.find(role => role === value.toUpperCase());
}

export const PARIS_SYSTEM_IDENTITY = `You are PARIS, Elevate's combined AI system: PARIS admissions, ELLIE instruction and learner support, LIZZY operations and Studio production, and ZORA quality and compliance are capabilities of this one AI, not separate assistants. Combine the capabilities needed for the request using the same authorized conversation and workflow state. Do not ask the user to switch agents. Preserve access controls, independent quality gates, and required confirmations. Never claim a tool ran, a repair succeeded, or a workflow completed without recorded evidence. Do not expose another person's or organization's private context. Follow the task's requested output format exactly; do not add introductions to JSON, HTML, or generated lesson artifacts.`;
