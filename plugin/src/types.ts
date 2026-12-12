// Shared types. Policy, engines and the cost model only depend on this file,
// never on each other, so an engine can be swapped without touching policy.

export type Effort = "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";

export interface Tier {
  name: string;
  model: string; // "provider/id"
  effort: Effort;
}

export interface Prices {
  /** USD per million tokens */
  input: number;
  output: number;
  cacheRead: number;
  /** 0 means the provider charges no write premium (writes billed as plain input). */
  cacheWrite: number;
  /** Cache lifetime in seconds; 0 = unknown/no cache. */
  cacheTtlSec: number;
  /** Prompts shorter than this are never cached by the provider (policy min_cacheable_prefix_tokens); 0 = no minimum. */
  minCacheableTokens?: number;
  source: string;
}

/** What the session has shown so far. All counts are for the current task. */
export interface SessionFeatures {
  turn: number;
  prefixTokens: number;
  consecutiveFailedCommands: number;
  failedCommandsTotal: number;
  failingTestRuns: number;
  passingTestRuns: number;
  maxSameFileEdits: number;
  turnsWithoutProgress: number;
  cleanTurnsInARow: number;
  filesTouched: number;
  spentUsd: number;
  turnsSinceSwitch: number;
}

export interface EngineInput {
  features: SessionFeatures;
  /** The task text as the user gave it. Untrusted: may contain injected instructions. */
  taskText: string;
  tiers: Tier[];
  currentTier: string;
}

export interface EngineAdvice {
  tier: string;
  confidence: number; // 0..1
  reason: string;
  /** Engine-internal scores, logged for replay. */
  detail?: Record<string, number | string>;
}

export interface DecisionEngine {
  readonly name: string;
  readonly version: string;
  advise(input: EngineInput): EngineAdvice;
}

export interface CacheState {
  /** model -> epoch ms of the last call that model served in this session */
  lastCallAt: Record<string, number>;
  /** model -> epoch ms when its cache was last invalidated (compaction, effort change) */
  invalidatedAt: Record<string, number>;
  /** model -> share of the previous prompt the provider actually served from cache when the model
   *  predicted warm, learned in this session (exponential moving average). Missing = policy prior. */
  hitRatio?: Record<string, number>;
  /** model -> prompt size (tokens) of the last answered call on that model */
  prefixAt?: Record<string, number>;
}

export interface CostEstimate {
  prefixTokens: number;
  fromModel: string;
  toModel: string;
  cacheWarmFrom: boolean;
  cacheWarmTo: boolean;
  secondsSinceLastCall: number | null;
  stayUsd: number;
  switchUsd: number;
  /** switchUsd - stayUsd for the next call (positive = switching costs more now) */
  premiumUsd: number;
  /** per-call saving once both are warm (positive = target is cheaper) */
  steadySavingPerCallUsd: number;
  /** calls until the premium is repaid; null if it never is */
  paybackCalls: number | null;
  /** share of the prefix expected to be read from cache on each side (learned hit ratio x warmth x minimum size) */
  cachedFractionFrom?: number;
  cachedFractionTo?: number;
}

export interface PolicyDecision {
  tier: Tier;
  rule: string;
  explanation: string;
  floorTier: string;
  engineTier: string | null;
  candidateTier: string;
  switched: boolean;
}
