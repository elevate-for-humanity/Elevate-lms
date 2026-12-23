/**
 * AI Gateway Module - Agent Registry
 *
 * Manages all AI agents (PARIS, ELLIE, LIZZY, ZORA) with their
 * configurations, capabilities, and health monitoring.
 */

import { AIAgent, AgentIntent, AgentStatus } from './types';

import type { AgentConfig, AgentCapabilities, AgentHealthStatus } from './types';
import { AI_SUPPORTING_LANES } from './lanes';

/**
 * The plain-language roster entry for one member of the AI team
 * (owner order, Dec 23, 2026: "I need each product to show me what
 * agent means what"). Every product surface that presents the team
 * reads THESE records — the roster lives in the registry (agents) and
 * in lib/ai/lanes.ts (supporting lanes), nowhere else. Written for a
 * business owner, not an engineer.
 */
export interface AgentRosterEntry {
  key: string;
  name: string;
  /** What the name is / stands for, in plain words. */
  plainName: string;
  /** Its ONE job. */
  job: string;
  /** What it takes in. */
  takesIn: string;
  /** What finished work it puts out. */
  putsOut: string;
  /** Where its proof lives — the ledger/record that backs its claims. */
  proof: string;
}

// ============================================================
// Pre-defined Agent Configurations
// ============================================================

const PARIS_CAPABILITIES: AgentCapabilities = {
  intents: [AgentIntent.ADMISSION, AgentIntent.COURSE_BUILDER, AgentIntent.OPS],
  maxConcurrentTasks: 5,
  timeout: 300000, // 5 minutes
  retryable: true,
  requiresApproval: false,
};

const ELLIE_CAPABILITIES: AgentCapabilities = {
  intents: [AgentIntent.STUDENT_SUPPORT, AgentIntent.ENROLLMENT, AgentIntent.COURSE_BUILDER],
  maxConcurrentTasks: 10,
  timeout: 180000, // 3 minutes
  retryable: true,
  requiresApproval: false,
};

const LIZZY_CAPABILITIES: AgentCapabilities = {
  // Owner's role split (Dec 7, 2026): Lizzy PRODUCES — content/course
  // production work, executed by the real engine in lib/ai/lizzy/engine.ts.
  intents: [AgentIntent.OPS, AgentIntent.COURSE_BUILDER],
  maxConcurrentTasks: 8,
  timeout: 240000, // 4 minutes
  retryable: true,
  requiresApproval: false,
};

const ZORA_CAPABILITIES: AgentCapabilities = {
  intents: [AgentIntent.COMPLIANCE, AgentIntent.CAREER_PLACEMENT],
  maxConcurrentTasks: 6,
  timeout: 300000, // 5 minutes
  retryable: true,
  requiresApproval: true,
};

const ROUTER_CAPABILITIES: AgentCapabilities = {
  intents: Object.values(AgentIntent),
  maxConcurrentTasks: 20,
  timeout: 60000, // 1 minute
  retryable: false,
  requiresApproval: false,
};

// Default agent configurations
const DEFAULT_AGENTS: AgentConfig[] = [
  {
    id: 'agent-paris',
    name: 'PARIS (Public Assistance, Recruitment & Intake System)',
    type: AIAgent.PARIS,
    capabilities: PARIS_CAPABILITIES,
    endpoint: null, // admin host: POST /api/paris/execute + paris-code-repair cron
    priority: 10,
    maxConcurrentTasks: PARIS_CAPABILITIES.maxConcurrentTasks,
    status: AgentStatus.ACTIVE,
    metadata: {
      description:
        'PARIS = unblock/repair: intake guide + autonomous repair lane (gated proof)',
      keywords: ['interview', 'apply', 'program', 'eligibility', 'admission', 'paris'],
      roster: {
        key: 'paris',
        name: 'PARIS',
        plainName: 'PARIS — Public Assistance, Recruitment & Intake System',
        job: 'Fixes what is broken and unblocks what is stuck — and guides new applicants in the front door.',
        takesIn: 'A reported problem, a stuck application, a defect someone found.',
        putsOut: 'A finished, verified fix — or an applicant walked all the way to a submitted application.',
        proof:
          'The repair ledger (paris_code_repairs and paris_execution_runs): every fix PARIS claims is written there, and only there.',
      } satisfies AgentRosterEntry,
    },
  },
  {
    id: 'agent-ellie',
    name: 'ELLIE (Elevated Learning Intelligence Engine)',
    type: AIAgent.ELLIE,
    capabilities: ELLIE_CAPABILITIES,
    endpoint: null, // admin /api/admin/ai-assistant, LMS /api/learner/ellie, ai_tasks drain
    priority: 8,
    maxConcurrentTasks: ELLIE_CAPABILITIES.maxConcurrentTasks,
    status: AgentStatus.ACTIVE,
    metadata: {
      description: 'ELLIE = curriculum: course/learner checks (at-risk, dropout, lesson pace) + student support',
      keywords: [
        'progress',
        'course',
        'lesson',
        'enroll',
        'payment',
        'funding',
        'student',
        'support',
      ],
      roster: {
        key: 'ellie',
        name: 'ELLIE',
        plainName: 'ELLIE — Elevated Learning Intelligence Engine',
        job: 'Owns the courses and the learners — the curriculum.',
        takesIn: 'A program to build, a course to check, a learner who needs help.',
        putsOut: 'Complete, publishable courses — and learners checked on and supported.',
        proof:
          'The course builder\u2019s job record (ultimate_build_jobs) and her task record (ai_tasks): her builds and checks are written there.',
      } satisfies AgentRosterEntry,
    },
  },
  {
    id: 'agent-lizzy',
    name: 'LIZZY (Logistics & Intelligent Operations)',
    type: AIAgent.LIZZY,
    capabilities: LIZZY_CAPABILITIES,
    endpoint: null, // ai_tasks drain via admin /api/cron/ai-lanes-drain
    priority: 6,
    maxConcurrentTasks: LIZZY_CAPABILITIES.maxConcurrentTasks,
    status: AgentStatus.ACTIVE,
    metadata: {
      description: 'LIZZY = logistics: operations/queue execution of LIZZY ai_tasks via lib/ai/lizzy/engine.ts',
      keywords: ['approve', 'review', 'admin', 'queue', 'document', 'process', 'operation'],
      roster: {
        key: 'lizzy',
        name: 'LIZZY',
        plainName: 'LIZZY — Logistics & Intelligent Operations',
        job: 'Runs the day-to-day operations queue — the logistics.',
        takesIn: 'Operations jobs waiting in the queue — documents, reviews, bookkeeping and workflow tasks.',
        putsOut: 'Finished operations jobs, worked in order, none left silent.',
        proof: 'Her task record (ai_tasks): every job she takes and finishes is written there.',
      } satisfies AgentRosterEntry,
    },
  },
  {
    id: 'agent-zora',
    name: 'ZORA (Zero-Override Regulatory Advisor)',
    type: AIAgent.ZORA,
    capabilities: ZORA_CAPABILITIES,
    endpoint: null, // verification library + scoped compliance ai_tasks drain
    priority: 9,
    maxConcurrentTasks: ZORA_CAPABILITIES.maxConcurrentTasks,
    status: AgentStatus.ACTIVE,
    metadata: {
      description:
        'ZORA = compliance: signed verification verdicts, scoped corrective actions, and alarms when signing secret is missing',
      keywords: ['WIOA', 'DOL', 'compliance', 'credential', 'audit', 'certification', 'regulation'],
      roster: {
        key: 'zora',
        name: 'ZORA',
        plainName: 'ZORA — Zero-Override Regulatory Advisor',
        job: 'Compliance — checks the rules and signs the verdicts.',
        takesIn: 'Credentials and records that need checking — items expiring, items flagged out of line.',
        putsOut: 'Signed compliance verdicts and the corrections she orders — never a block on a student.',
        proof:
          'The compliance ledger (compliance_events): every verdict is written there, with her name and signature on it.',
      } satisfies AgentRosterEntry,
    },
  },
  {
    id: 'agent-router',
    name: 'ROUTER (Intent Router)',
    type: AIAgent.ROUTER,
    capabilities: ROUTER_CAPABILITIES,
    endpoint: null, // no router service exists; routing is in-process
    priority: 5,
    maxConcurrentTasks: ROUTER_CAPABILITIES.maxConcurrentTasks,
    status: AgentStatus.ACTIVE,
    metadata: {
      description: 'Fallback router for general queries and intent classification',
      keywords: ['help', 'question', 'general', 'info'],
    },
  },
];

// ============================================================
// Agent Registry Implementation
// ============================================================

export class AgentRegistry {
  private agents: Map<AIAgent, AgentConfig> = new Map();
  private agentTasks: Map<AIAgent, Set<string>> = new Map();
  private lastHeartbeat: Map<AIAgent, number> = new Map();

  constructor() {
    // Initialize with default agents
    DEFAULT_AGENTS.forEach((agent) => {
      this.register(agent);
    });
  }

  /**
   * Register a new agent with the registry
   */
  register(agent: AgentConfig): void {
    if (this.agents.has(agent.type)) {
      console.warn(`Agent ${agent.type} already registered, updating configuration`);
    }
    this.agents.set(agent.type, { ...agent });
    this.agentTasks.set(agent.type, new Set());
    // No fabricated heartbeat: health is unverified until a real
    // execution calls updateHeartbeat().
    this.lastHeartbeat.delete(agent.type);
  }

  /**
   * Get an agent by its type
   */
  getAgent(type: AIAgent): AgentConfig | null {
    const canonicalType = type === AIAgent.PARS ? AIAgent.PARIS : type;
    return this.agents.get(canonicalType) || null;
  }

  /**
   * Get all registered agents
   */
  getAllAgents(): AgentConfig[] {
    return Array.from(this.agents.values());
  }

  /**
   * The plain-language roster of the whole AI team, composed from
   * this registry (agents carrying metadata.roster) plus the
   * supporting lanes in lib/ai/lanes.ts. This is the single source
   * every product surface renders — a registry edit shows up here
   * with no second edit anywhere.
   */
  getRoster(): AgentRosterEntry[] {
    const fromRegistry = this.getAllAgents()
      .map((agent) => agent.metadata?.roster as AgentRosterEntry | undefined)
      .filter((entry): entry is AgentRosterEntry => Boolean(entry?.key && entry?.job));
    const agentKeys = new Set(fromRegistry.map((entry) => entry.key));
    const supporting = AI_SUPPORTING_LANES.filter((lane) => !agentKeys.has(lane.key));
    return [...fromRegistry, ...supporting];
  }

  /**
   * Get only available (active) agents
   */
  getAvailableAgents(): AgentConfig[] {
    const now = Date.now();
    return this.getAllAgents().filter((agent) => {
      const heartbeat = this.lastHeartbeat.get(agent.type);
      return (
        agent.status === AgentStatus.ACTIVE &&
        heartbeat !== undefined &&
        now - heartbeat <= 5 * 60 * 1000 &&
        this.getAgentLoad(agent.type) < agent.maxConcurrentTasks
      );
    });
  }

  /**
   * Select the best agent for a given intent
   */
  selectAgent(intent: AgentIntent): AgentConfig {
    const availableAgents = this.getAvailableAgents();

    // Filter agents that can handle this intent
    const capableAgents = availableAgents.filter((agent) =>
      agent.capabilities.intents.includes(intent),
    );

    if (capableAgents.length === 0) {
      // Fall back to router if no specific agent can handle the intent
      const router = this.getAgent(AIAgent.ROUTER);
      if (router && this.getAvailableAgents().some((a) => a.type === AIAgent.ROUTER)) {
        return router;
      }
      throw new Error(`No agent available for intent: ${intent}`);
    }

    // Sort by priority (higher priority first) and select the least loaded
    capableAgents.sort((a, b) => {
      const loadA = this.getAgentLoad(a.type);
      const loadB = this.getAgentLoad(b.type);
      const priorityDiff = b.priority - a.priority;

      // If priorities are equal, prefer the less loaded agent
      if (priorityDiff === 0) {
        return loadA - loadB;
      }
      return priorityDiff;
    });

    return capableAgents[0];
  }

  /**
   * Update an agent's status
   */
  updateStatus(agentId: string, status: AgentStatus): void {
    const agent = this.getAllAgents().find((a) => a.id === agentId);
    if (agent) {
      agent.status = status;
      if (status === AgentStatus.ACTIVE) {
        this.lastHeartbeat.set(agent.type, Date.now());
      }
    }
  }

  /**
   * Update status by agent type
   */
  updateStatusByType(type: AIAgent, status: AgentStatus): void {
    const agent = this.agents.get(type);
    if (agent) {
      agent.status = status;
      if (status === AgentStatus.ACTIVE) {
        this.lastHeartbeat.set(type, Date.now());
      }
    }
  }

  /**
   * Record task assignment to an agent
   */
  assignTask(agentType: AIAgent, taskId: string): void {
    const tasks = this.agentTasks.get(agentType);
    if (tasks) {
      tasks.add(taskId);
    }
  }

  /**
   * Record task completion for an agent
   */
  completeTask(agentType: AIAgent, taskId: string): void {
    const tasks = this.agentTasks.get(agentType);
    if (tasks) {
      tasks.delete(taskId);
    }
  }

  /**
   * Get the current load (number of active tasks) for an agent
   */
  getAgentLoad(type: AIAgent): number {
    const tasks = this.agentTasks.get(type);
    return tasks ? tasks.size : 0;
  }

  /**
   * Get health status for all agents
   */
  getHealth(): Record<string, AgentHealthStatus> {
    const health: Record<string, AgentHealthStatus> = {};

    this.getAllAgents().forEach((agent) => {
      const tasks = this.agentTasks.get(agent.type);
      const activeTasks = tasks ? tasks.size : 0;
      const loadPercentage = (activeTasks / agent.maxConcurrentTasks) * 100;

      health[agent.type] = {
        status: this.lastHeartbeat.has(agent.type) ? agent.status : AgentStatus.UNVERIFIED,
        load: Math.round(loadPercentage * 100) / 100,
        tasks: activeTasks,
        lastHeartbeat: this.lastHeartbeat.get(agent.type),
      };
    });

    return health;
  }

  /**
   * Get detailed status for all agents
   */
  getStatus(): {
    agents: AgentConfig[];
    totalTasks: number;
    averageLoad: number;
    healthyAgents: number;
  } {
    const agents = this.getAllAgents();
    const health = this.getHealth();

    let totalTasks = 0;
    let totalLoad = 0;
    let healthyAgents = 0;

    agents.forEach((agent) => {
      const agentHealth = health[agent.type];
      totalTasks += agentHealth.tasks;
      totalLoad += agentHealth.load;
      if (agent.status === AgentStatus.ACTIVE && this.lastHeartbeat.has(agent.type)) {
        healthyAgents++;
      }
    });

    return {
      agents,
      totalTasks,
      averageLoad: agents.length > 0 ? totalLoad / agents.length : 0,
      healthyAgents,
    };
  }

  /**
   * Check if any agents are healthy
   */
  isHealthy(): boolean {
    return this.getAvailableAgents().length > 0;
  }

  /**
   * Get agents by intent capability
   */
  getAgentsByIntent(intent: AgentIntent): AgentConfig[] {
    return this.getAllAgents().filter((agent) => agent.capabilities.intents.includes(intent));
  }

  /**
   * Update agent heartbeat
   */
  updateHeartbeat(type: AIAgent): void {
    this.lastHeartbeat.set(type, Date.now());
  }

  /**
   * Check for stale agents (no heartbeat in 5 minutes)
   */
  detectStaleAgents(): AIAgent[] {
    const staleThreshold = 5 * 60 * 1000; // 5 minutes
    const now = Date.now();
    const stale: AIAgent[] = [];

    this.agents.forEach((_agent, type) => {
      const heartbeat = this.lastHeartbeat.get(type);
      if (heartbeat === undefined || now - heartbeat > staleThreshold) {
        stale.push(type);
      }
    });

    return stale;
  }
}

// ============================================================
// Singleton Instance
// ============================================================

let agentRegistryInstance: AgentRegistry | null = null;

export function getAgentRegistry(): AgentRegistry {
  if (!agentRegistryInstance) {
    agentRegistryInstance = new AgentRegistry();
  }
  return agentRegistryInstance;
}

/** The canonical AI Team roster — see AgentRegistry.getRoster(). */
export function getAgentRoster(): AgentRosterEntry[] {
  return getAgentRegistry().getRoster();
}

export function resetAgentRegistry(): void {
  agentRegistryInstance = null;
}

export { AIAgent, AgentIntent, AgentStatus };
export type { AgentConfig, AgentCapabilities, AgentHealthStatus };
