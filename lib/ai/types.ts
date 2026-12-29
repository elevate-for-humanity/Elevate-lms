/**
 * AI Gateway Module - Type Definitions
 *
 * Unified type system for all AI agents (PARS, ELLIE, LIZZY, ZORA)
 * and the AI routing/orchestration infrastructure.
 */

export enum AIAgent {
  PARIS = 'PARIS',
  /** @deprecated Compatibility alias for historical callers. */
  PARS = 'PARS',
  ELLIE = 'ELLIE',
  LIZZY = 'LIZZY',
  ZORA = 'ZORA',
  ROUTER = 'ROUTER',
}

export enum AgentIntent {
  ADMISSION = 'ADMISSION',
  STUDENT_SUPPORT = 'STUDENT_SUPPORT',
  ENROLLMENT = 'ENROLLMENT',
  COURSE_BUILDER = 'COURSE_BUILDER',
  COMPLIANCE = 'COMPLIANCE',
  OPS = 'OPS',
  CAREER_PLACEMENT = 'CAREER_PLACEMENT',
  GENERAL = 'GENERAL',
}

export enum TaskPriority {
  LOW = 'LOW',
  MEDIUM = 'MEDIUM',
  HIGH = 'HIGH',
  CRITICAL = 'CRITICAL',
}

export enum TaskStatus {
  QUEUED = 'QUEUED',
  IN_PROGRESS = 'IN_PROGRESS',
  COMPLETED = 'COMPLETED',
  FAILED = 'FAILED',
  PENDING_APPROVAL = 'PENDING_APPROVAL',
}

export enum MessageType {
  TASK_ASSIGNED = 'TASK_ASSIGNED',
  TASK_COMPLETED = 'TASK_COMPLETED',
  TASK_FAILED = 'TASK_FAILED',
  EVENT = 'EVENT',
  NOTIFICATION = 'NOTIFICATION',
  APPROVAL_REQUIRED = 'APPROVAL_REQUIRED',
}

export enum AgentStatus {
  /** No live execution evidence yet — never fabricate ACTIVE/health. */
  UNVERIFIED = 'unverified',
  ACTIVE = 'active',
  BUSY = 'busy',
  OFFLINE = 'offline',
}

export enum MessageBusChannel {
  ADMISSIONS = 'admissions',
  STUDENT_LIFECYCLE = 'student-lifecycle',
  ENROLLMENTS = 'enrollments',
  COMPLIANCE = 'compliance',
  OPERATIONS = 'operations',
  SYSTEM = 'system',
}

export enum EventType {
  APPLICATION_SUBMITTED = 'APPLICATION_SUBMITTED',
  INTERVIEW_STARTED = 'INTERVIEW_STARTED',
  INTERVIEW_COMPLETED = 'INTERVIEW_COMPLETED',
  ENROLLMENT_APPROVED = 'ENROLLMENT_APPROVED',
  ENROLLMENT_REJECTED = 'ENROLLMENT_REJECTED',
  COURSE_COMPLETED = 'COURSE_COMPLETED',
  CERTIFICATE_ISSUED = 'CERTIFICATE_ISSUED',
  JOB_PLACED = 'JOB_PLACED',
  COMPLIANCE_ALERT = 'COMPLIANCE_ALERT',
}

export interface AgentCapabilities {
  intents: AgentIntent[];
  maxConcurrentTasks: number;
  timeout: number;
  retryable: boolean;
  requiresApproval: boolean;
}

export interface AgentConfig {
  id: string;
  name: string;
  type: AIAgent;
  capabilities: AgentCapabilities;
  endpoint: string | null;
  priority: number;
  maxConcurrentTasks: number;
  status: AgentStatus;
  metadata?: Record<string, unknown>;
}

export interface AgentMessage {
  id: string;
  type: MessageType;
  source: AIAgent;
  target?: AIAgent;
  channel?: MessageBusChannel;
  payload: Record<string, unknown>;
  correlationId?: string;
  timestamp: number;
  metadata?: Record<string, unknown>;
}

export interface MessageBusSubscription {
  id: string;
  channel: string;
  handler: (message: AgentMessage) => void;
  unsubscribe: () => void;
}

export interface TaskPayload {
  id: string;
  agentType: AIAgent;
  intent: AgentIntent;
  payload: Record<string, unknown>;
  priority: TaskPriority;
  status: TaskStatus;
  result?: unknown;
  error?: string;
  attempts: number;
  maxAttempts: number;
  timeout: number;
  startedAt?: number;
  completedAt?: number;
  createdAt: number;
  updatedAt: number;
  metadata?: Record<string, unknown>;
}

export interface TaskCreationOptions {
  agent: AIAgent;
  intent: AgentIntent;
  payload: Record<string, unknown>;
  priority?: TaskPriority;
  timeout?: number;
  maxAttempts?: number;
}

export interface IntentClassification {
  intent: AgentIntent;
  confidence: number;
  params: Record<string, unknown>;
  matchedKeywords: string[];
}

export interface RoutingDecision {
  agent: AIAgent;
  priority: TaskPriority;
  task: TaskPayload;
  confidence: number;
}

export interface EventPayload {
  id: string;
  type: EventType;
  timestamp: number;
  source: string;
  data: Record<string, unknown>;
  metadata?: Record<string, unknown>;
}

export interface EventSubscription {
  id: string;
  eventType: string;
  handler: (event: EventPayload) => void;
  unsubscribe: () => void;
}

export interface AIRequest {
  message: string;
  context?: Record<string, unknown>;
  agent?: AIAgent;
  priority?: TaskPriority;
  correlationId?: string;
  metadata?: Record<string, unknown>;
}

export interface AIResponse {
  taskId: string;
  agent: AIAgent;
  intent: AgentIntent;
  result: unknown;
  nextSteps?: string[];
  metadata?: Record<string, unknown>;
  error?: string;
}

export interface GatewayHealthStatus {
  status: 'healthy' | 'degraded' | 'unhealthy';
  agents: Record<string, AgentHealthStatus>;
  tasks: {
    queued: number;
    inProgress: number;
    completed: number;
    failed: number;
  };
  uptime: number;
}

export interface AgentHealthStatus {
  // 'unverified' = no live heartbeat evidence yet; never fabricate health.
  status: AgentStatus;
  load: number;
  tasks: number;
  lastHeartbeat?: number;
}

export interface TaskFilterOptions {
  agent?: AIAgent;
  status?: TaskStatus;
  intent?: AgentIntent;
  limit?: number;
  offset?: number;
}

export interface WebhookConfig {
  id: string;
  url: string;
  eventTypes: EventType[];
  secret: string;
  enabled: boolean;
  createdAt: number;
}

export interface WebhookDelivery {
  id: string;
  webhookId: string;
  event: EventPayload;
  status: 'pending' | 'delivered' | 'failed';
  attempts: number;
  lastAttempt?: number;
  response?: {
    status: number;
    body: string;
  };
  createdAt: number;
}

export interface CorrelationContext {
  correlationId: string;
  spanId?: string;
  parentSpanId?: string;
  traceId?: string;
}

export interface ExecutionContext {
  request: AIRequest;
  correlation: CorrelationContext;
  startTime: number;
  agent?: AIAgent;
  intent?: AgentIntent;
}

export type AIProviderName =
  | 'openai'
  | 'anthropic'
  | 'gemini'
  | 'google'
  | 'cloudflare'
  | 'azure'
  | 'groq'
  | 'xai'
  | 'elevate'
  | 'none';
export type AIImageProviderName = 'dalle' | 'stability' | 'azure' | 'none';

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface ChatCompletionOptions {
  /** Internal run or task identifier for correlating runtime observations. */
  correlationId?: string;
  /** Who writes this call's provider_usage_ledger row. 'service' (the
   * default): aiChat records the call best-effort when no paid-inference
   * wrapper is metering it. 'caller': the caller meters the call itself
   * (e.g. PARIS code repair records its own elevate turns) — aiChat must
   * not write a second row. */
  usageMetering?: 'service' | 'caller';
  /** The person whose action caused this call, when a person caused it.
   * Recorded as the provider_usage_ledger row's actor so per-person
   * internal-usage quotas can see and bind the call. Automation acting
   * in its own right (crew repairs, scheduled work) omits it or passes
   * its own recorded actor exactly as before; this field never changes
   * who is served or what is charged — attribution only. */
  actorId?: string | null;
  /** Mutable receipt holder for streamed calls. The provider stream
   * contract yields text deltas; the call's usage receipt (model,
   * provider, token usage) cannot travel back as a generator return
   * value through the observability stream wrapper, so the streaming
   * service fills this holder when the stream completes and meters
   * from it exactly as the non-streaming path meters its result. */
  streamReceiptHolder?: ChatStreamReceiptHolder;
  signal?: AbortSignal;
  model?: string;
  /** Exact customer-selected model requires a response receipt, not a fallback label. */
  strictModelReceipt?: boolean;
  messages: ChatMessage[];
  temperature?: number;
  maxTokens?: number;
  provider?: AIProviderName | string;
  /** Restrict inference to infrastructure owned and operated by Elevate. */
  providerPolicy?: 'canonical' | 'owned-only' | 'repair-fallback';
  /** Require provider-native JSON output when supported. */
  jsonMode?: boolean;
  /** Preferred owned-model serving tier for this call. Waited-on interactive
   * work (customer chat, studio jobs, team chat) passes 'gpu'; background
   * work (repair drains, crew pieces, batch) passes 'cpu' or omits it and
   * keeps the platform default. The owned provider degrades honestly: when
   * the preferred tier is not configured or is unreachable it serves from
   * the other tier and reports that on the result instead of failing. */
  inferenceTier?: 'gpu' | 'cpu';
  /** Engine-family capacity pool for this call (engine separation,
   * Dec 29, 2026): 'house' = PARIS repair + crew lanes, 'customer' =
   * Invicta customer load, 'build' = Course Builder + Dev Studio
   * jobs. Pools split the CPU tier's capacity behind the one
   * owned-model endpoint contract so one family's burst cannot take
   * another family's seats. The GPU tier is one shared pool and
   * ignores the split. When the named pool is not configured the
   * owned provider serves from the shared house endpoint and reports
   * poolFallback on the result. When omitted, the provider uses the
   * ambient pool context (runWithOwnedModelPool) if one is active,
   * and otherwise the legacy unpooled resolution — the call contract
   * is unchanged for every existing caller. */
  inferencePool?: 'house' | 'customer' | 'build';
}

export interface ChatCompletionResult {
  content: string;
  model: string;
  provider?: string;
  /** Owned-model tier that actually served this call, when known. */
  inferenceTier?: 'gpu' | 'cpu';
  /** Tier the caller asked for, when a tier preference was in play. */
  requestedTier?: 'gpu' | 'cpu';
  /** True when the call was served by a different tier than requested —
   * the honest degradation marker; never set silently. */
  tierFallback?: boolean;
  /** Owned-model capacity pool that actually served this call, when a
   * pool was in play: a family pool name, or 'gpu' for the shared GPU
   * pool. Absent when no pool was requested or ambient. */
  inferencePool?: 'house' | 'customer' | 'build' | 'gpu';
  /** Pool the caller asked for, when a pool preference was in play. */
  requestedPool?: 'house' | 'customer' | 'build';
  /** True when the call was served by a different pool than requested
   * (the named pool is not configured yet, so the shared house
   * endpoint served) — the honest degradation marker for pools. */
  poolFallback?: boolean;
  usage?: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
  };
}

/** Receipt holder for a streamed chat call: the streaming service sets
 * `result` when the stream completes with the same receipt shape the
 * non-streaming path returns, so streamed calls meter identically. */
export interface ChatStreamReceiptHolder {
  result?: ChatCompletionResult;
}

export interface ImageGenerationOptions {
  prompt: string;
  count?: number;
  size?: '1024x1024' | '1024x1792' | '1792x1024';
  format?: 'url' | 'b64_json';
  style?: 'natural' | 'vivid';
}

export interface GeneratedImage {
  url?: string;
  b64Json?: string;
}

export interface QuizGenerationOptions {
  topic?: string;
  content?: string;
  count?: number;
  difficulty?: 'easy' | 'medium' | 'hard';
}

export interface QuizQuestion {
  question: string;
  type: 'multiple_choice' | 'true_false' | 'open_ended';
  options?: string[];
  correctAnswer: string | boolean;
  explanation?: string;
}

export interface GradingOptions {
  question: string;
  studentAnswer: string;
  correctAnswer?: string;
  rubric?: string;
  maxScore?: number;
}

export interface GradingResult {
  score: number;
  maxScore: number;
  feedback: string;
  passed: boolean;
}

export interface AIProvider {
  readonly name: string;
  isAvailable(): boolean;
  chat(options: ChatCompletionOptions): Promise<ChatCompletionResult>;
}

export interface AIImageProvider {
  editImage?(input: {bytes: Buffer; mime: string; prompt: string; transparent?: boolean}): Promise<GeneratedImage[]>;
  isAvailable(): boolean;
  generateImage(options: ImageGenerationOptions): Promise<GeneratedImage[]>;
}
