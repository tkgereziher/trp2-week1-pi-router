// The policy: loads the readable YAML file and turns engine advice into a decision.
// Order of rules (first match decides, floors are applied last and always win):
//   1. routing off            -> pinned model
//   2. hard cost ceiling      -> lowest allowed tier
//   3. step-up signal         -> one tier up            (policy's own signals, not the engine's)
//   3b. top tier not helping  -> one tier down          (v3.1: no progress for N turns at the top)
//   4. engine advice          -> up freely (soft ceiling / latency permitting);
//                                down one tier only if step_down conditions hold
//   5. no-switch guards       -> stay (too soon, or a step down that does not pay back)
//   6. floor                  -> never below the min tier of any sensitive path touched
import { readFileSync } from "node:fs";
import { parse } from "yaml";
import type { CostEstimate, EngineAdvice, PolicyDecision, SessionFeatures, Tier } from "./types.js";

export interface SensitivePath {
  pattern: string;
  min_tier: string;
  why?: string;
}

export interface Policy {
  version: string;
  routing_enabled: boolean;
  pinned: { model: string; effort: Tier["effort"] };
  tiers: Tier[];
  start_tier: string;
  sensitive_paths: SensitivePath[];
  cost_ceiling_per_task_usd: number;
  cost_ceiling_soft_fraction: number;
  latency_target_ms_per_call: number;
  step_up: {
    failed_commands_in_a_row: number;
    failing_test_runs: number;
    same_file_edits: number;
    turns_without_progress: number;
  };
  step_down: { clean_turns_in_a_row: number; require_cache_cold_or_payback_within_calls: number };
  no_switch: { min_turns_between_switches: number; payback_horizon_calls: number };
  engine_min_confidence: number;
  subtasks: { enabled: boolean; default_tier: string; max_per_task: number };
  cache_ttl_seconds_override: Record<string, number>;
  effort_change_cache: Record<string, "full" | "system_only" | "none">;
  price_overrides: Record<string, Partial<{ input: number; output: number; cacheRead: number; cacheWrite: number; why: string }>>;
  reference_model: string;
  /** Providers whose calls are billed at $0 (free tiers). Reference cost is still computed at list price. */
  free_tier_providers?: string[];
  /** Switch provider after this many provider errors in a row (413: at once), and rest the failed model. */
  failover?: { after_errors: number; cooldown_seconds: number };
  /** Requests per rolling minute allowed per model (free-tier limits). Applies with routing on AND off. */
  rate_limits_per_minute?: Record<string, number>;
  /** Input tokens per rolling minute allowed per model (free-tier token limits). Applies in every configuration. */
  input_tokens_per_minute?: Record<string, number>;
  // ---- v3.1 (all optional; absent = v3.0.0 behaviour) ----
  /** Opening turns in which reading or a new successful command counts as progress (until the first edit). */
  signals?: { exploration_turns: number };
  /** At the top tier with no progress for this many turns, step down one tier; then "no progress" alone
   *  cannot step up again for cooldown_turns (failure signals still can). */
  top_not_helping?: { turns_without_progress: number; cooldown_turns: number };
  /** Ask Pi to compact the conversation when the prompt passes this size (routing on only). */
  compaction?: { above_prefix_tokens: number; min_turns_between: number };
  /** Prompts below this size are never cached by the provider (per provider). */
  min_cacheable_prefix_tokens?: Record<string, number>;
  /** Learn each model's real cache-hit share in the session: alpha = weight of the newest call, prior = starting share. */
  cache_hit_learning?: { alpha: number; prior: number };
  /** Rewrite a provider limit error that Pi would not retry (its text mentions "billing" or "quota") when a retry
   *  can succeed: a per-minute limit, or after the router rotated the key or failed over. */
  retry_provider_limits_pi_refuses?: boolean;
  /** Env var names holding keys for each provider, in order. The first is the one Pi reads; on a daily limit
   *  the router copies the next key into it. Applies with routing on and off. */
  key_rotation?: Record<string, string[]>;
  /** Share request pacing across Pi processes on this machine through a ledger file (PI_ROUTER_PACE_FILE). */
  shared_pacing?: boolean;
}

/** Whether a provider limit is per minute (retrying later helps), per day (it does not), or unknown. */
export function limitScope(msg: string): "minute" | "day" | "unknown" {
  if (/per.?day|perday|daily|free-models-per-day|requests per day/i.test(msg)) return "day";
  if (/per.?minute|perminute|\brpm\b|\btpm\b|tokens per minute/i.test(msg)) return "minute";
  return "unknown";
}

/** Pi 1.8.0's list of errors it never retries (NON_RETRYABLE_PROVIDER_LIMIT_ERROR_PATTERN in its agent session).
 *  Gemini's free-tier 429s match "billing" even when they are per-minute limits (FAILURES.md F1, F5, F6). */
export const PI_NON_RETRYABLE = /GoUsageLimitError|FreeUsageLimitError|Monthly usage limit reached|available balance|insufficient_quota|out of budget|quota exceeded|billing|subscription_sharing_usage_limit_exceeded|subscription_sharing_workplace_individual_usage_limit_exceeded|"code"\s*:\s*"?1308(?![0-9])/i;
export function piRefusesRetry(msg: string): boolean {
  return PI_NON_RETRYABLE.test(msg);
}

/** How long to wait (ms) so that the input tokens sent to a model in any rolling 60 s window,
 *  plus the next request's `nextTokens`, stay within `limit`. `sent` holds [time ms, tokens]. */
export function tokenPaceDelayMs(sent: Array<[number, number]>, limit: number | undefined, nextTokens: number, now: number): number {
  if (!limit || limit <= 0) return 0;
  const recent = sent.filter(([t]) => now - t < 60_000).sort((a, b) => a[0] - b[0]);
  let total = recent.reduce((a, [, n]) => a + n, 0) + nextTokens;
  if (total <= limit) return 0;
  // drop the oldest entries until the rest fits; wait until the last dropped one leaves the window
  for (const [t, n] of recent) {
    total -= n;
    if (total <= limit) return t + 60_000 - now + 250;
  }
  return 60_250; // the next request alone is over the limit: wait out a full window
}

/** How long to wait (ms) before the next request to a model so that at most `limit`
 *  requests fall in any rolling 60 s window. `sent` holds recent request times (ms). */
export function paceDelayMs(sent: number[], limit: number | undefined, now: number): number {
  if (!limit || limit <= 0) return 0;
  const recent = sent.filter((t) => now - t < 60_000).sort((a, b) => a - b);
  if (recent.length < limit) return 0;
  return recent[recent.length - limit] + 60_000 - now + 250;
}

/** Classifies a provider error message the way the failover rule needs it. */
export function errorKind(msg: string): "413" | "429" | "503" | "other" {
  if (/\b413\b|too large|request entity/i.test(msg)) return "413";
  if (/\b429\b|rate.?limit|quota|resource.?exhausted/i.test(msg)) return "429";
  if (/\b50[0-9]\b|overloaded|unavailable|high demand/i.test(msg)) return "503";
  return "other";
}

/** The tier to fail over to: another provider, not cooling down, nearest to the current tier (ties go up). */
export function failoverTarget(p: Policy, fromModel: string, currentIndex: number, cooling: (model: string) => boolean): Tier | undefined {
  const provider = fromModel.slice(0, fromModel.indexOf("/"));
  const others = p.tiers
    .map((t, i) => ({ t, i }))
    .filter(({ t }) => t.model.slice(0, t.model.indexOf("/")) !== provider && !cooling(t.model));
  others.sort((a, b) => Math.abs(a.i - currentIndex) - Math.abs(b.i - currentIndex) || b.i - a.i);
  return others[0]?.t;
}

export function loadPolicy(path: string): Policy {
  const raw = parse(readFileSync(path, "utf8")) as Policy;
  validatePolicy(raw);
  return raw;
}

export function validatePolicy(p: Policy): void {
  const errs: string[] = [];
  if (!p.version) errs.push("version missing");
  if (!Array.isArray(p.tiers) || p.tiers.length < 1) errs.push("tiers must be a non-empty list");
  const names = new Set(p.tiers?.map((t) => t.name));
  const check = (n: string, where: string) => {
    if (!names.has(n)) errs.push(`${where}: unknown tier "${n}"`);
  };
  check(p.start_tier, "start_tier");
  check(p.subtasks?.default_tier, "subtasks.default_tier");
  for (const s of p.sensitive_paths ?? []) check(s.min_tier, `sensitive_paths ${s.pattern}`);
  if (!(p.engine_min_confidence >= 0 && p.engine_min_confidence <= 1)) errs.push("engine_min_confidence must be 0..1");
  if (!(p.cost_ceiling_per_task_usd > 0)) errs.push("cost_ceiling_per_task_usd must be > 0");
  // The switch rules read these sections key by key. A missing or misspelled key reads as
  // undefined, every comparison with undefined is false, and the rule would silently never fire.
  const sections: Record<string, string[]> = {
    step_up: ["failed_commands_in_a_row", "failing_test_runs", "same_file_edits", "turns_without_progress"],
    step_down: ["clean_turns_in_a_row", "require_cache_cold_or_payback_within_calls"],
    no_switch: ["min_turns_between_switches", "payback_horizon_calls"],
  };
  for (const [sec, keys] of Object.entries(sections)) {
    const v = (p as unknown as Record<string, unknown>)[sec];
    if (v === null || typeof v !== "object" || Array.isArray(v)) {
      errs.push(`${sec} section missing`);
      continue;
    }
    const obj = v as Record<string, unknown>;
    for (const k of keys) {
      const n = obj[k];
      if (!(typeof n === "number" && Number.isFinite(n) && n >= 0)) errs.push(`${sec}.${k} missing or not a number >= 0`);
    }
    for (const k of Object.keys(obj)) if (!keys.includes(k)) errs.push(`${sec}.${k} is not a known key (misspelled?)`);
  }
  const optional: Record<string, string[]> = {
    signals: ["exploration_turns"],
    top_not_helping: ["turns_without_progress", "cooldown_turns"],
    compaction: ["above_prefix_tokens", "min_turns_between"],
    cache_hit_learning: ["alpha", "prior"],
  };
  for (const [sec, keys] of Object.entries(optional)) {
    const v = (p as unknown as Record<string, unknown>)[sec];
    if (v === undefined) continue;
    if (v === null || typeof v !== "object" || Array.isArray(v)) {
      errs.push(`${sec} must be a section`);
      continue;
    }
    const obj = v as Record<string, unknown>;
    for (const k of keys) {
      const n = obj[k];
      if (!(typeof n === "number" && Number.isFinite(n) && n >= 0)) errs.push(`${sec}.${k} missing or not a number >= 0`);
    }
    for (const k of Object.keys(obj)) if (!keys.includes(k)) errs.push(`${sec}.${k} is not a known key (misspelled?)`);
  }
  const chl = p.cache_hit_learning;
  if (chl && !(chl.alpha > 0 && chl.alpha <= 1 && chl.prior <= 1)) errs.push("cache_hit_learning: alpha must be in (0, 1] and prior in [0, 1]");
  for (const [prov, vars] of Object.entries(p.key_rotation ?? {})) {
    if (!Array.isArray(vars) || vars.length < 1 || vars.some((v) => typeof v !== "string" || !/^[A-Z][A-Z0-9_]*$/.test(v))) errs.push(`key_rotation.${prov} must be a list of env var names`);
  }
  if (errs.length) throw new Error(`Invalid router policy: ${errs.join("; ")}`);
}

export function tierIndex(p: Policy, name: string): number {
  return p.tiers.findIndex((t) => t.name === name);
}

/** Tiers can share a model at different efforts, so match the effort too when it is known. */
export function tierForModel(p: Policy, model: string, effort?: string): Tier | undefined {
  return p.tiers.find((t) => t.model === model && (effort === undefined || t.effort === effort)) ?? (effort === undefined ? undefined : p.tiers.find((t) => t.model === model));
}

/** The pinned model as a tier. Routing off means plain Pi: exactly this model and effort, no floors. */
export function pinnedTier(p: Policy): Tier {
  return { name: "pinned", model: p.pinned.model, effort: p.pinned.effort };
}

// ---- sensitive-path floors -------------------------------------------------

export function globToRegExp(glob: string): RegExp {
  let re = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === "*" && glob[i + 1] === "*") {
      if (glob[i + 2] === "/") {
        re += "(?:.*/)?";
        i += 2;
      } else {
        re += ".*";
        i += 1;
      }
    } else if (c === "*") re += "[^/]*";
    else if (c === "?") re += "[^/]";
    else re += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${re}$`);
}

/** Returns the highest floor implied by the touched paths, and which pattern set it. */
export function floorFor(p: Policy, touchedPaths: Iterable<string>): { tier: string; pattern: string | null } {
  let best = 0;
  let pattern: string | null = null;
  const compiled = p.sensitive_paths.map((s) => ({ s, re: globToRegExp(s.pattern) }));
  for (const raw of touchedPaths) {
    const path = raw.replace(/\\/g, "/");
    const candidates = [path, path.replace(/^\/+/, ""), `/${path.replace(/^\/+/, "")}`];
    for (const { s, re } of compiled) {
      if (candidates.some((c) => re.test(c))) {
        const idx = tierIndex(p, s.min_tier);
        if (idx > best) {
          best = idx;
          pattern = s.pattern;
        }
      }
    }
  }
  return { tier: p.tiers[best].name, pattern };
}

// ---- the decision ------------------------------------------------------------

export interface DecideInput {
  currentTier: string;
  features: SessionFeatures;
  touchedPaths: Iterable<string>;
  advice: EngineAdvice | null;
  routingEnabled: boolean;
  /** median latency (ms) of recent calls per tier name */
  recentLatencyMs: Record<string, number | undefined>;
  /** estimate for moving from current tier to a candidate tier */
  estimate: (to: Tier) => CostEstimate;
  /** turns since the router last stepped down because the top tier was not helping (undefined = never) */
  turnsSinceTopGiveUp?: number;
}

export function decide(p: Policy, d: DecideInput): PolicyDecision & { estimate: CostEstimate | null } {
  const cur = Math.max(0, tierIndex(p, d.currentTier));
  const floor = floorFor(p, d.touchedPaths);
  const floorIdx = tierIndex(p, floor.tier);
  const f = d.features;
  const engineIdx = d.advice ? tierIndex(p, d.advice.tier) : -1;
  const top = p.tiers.length - 1;

  const out = (idx: number, rule: string, explanation: string, est: CostEstimate | null = null) => {
    // 6. floor always wins
    let finalIdx = idx;
    let finalRule = rule;
    let finalExpl = explanation;
    if (finalIdx < floorIdx) {
      finalIdx = floorIdx;
      finalRule = `floor:${floor.pattern}`;
      finalExpl = `Work touched ${floor.pattern}, which must run on at least ${floor.tier}; ${explanation.toLowerCase()} was overridden.`;
    }
    const tier = p.tiers[finalIdx];
    return {
      tier,
      rule: finalRule,
      explanation: finalExpl,
      floorTier: floor.tier,
      engineTier: d.advice?.tier ?? null,
      candidateTier: p.tiers[idx].name,
      switched: finalIdx !== cur,
      estimate: finalIdx !== cur ? (est ?? d.estimate(tier)) : est,
    };
  };

  // 1. routing off
  if (!d.routingEnabled) {
    const tier = pinnedTier(p);
    return {
      tier,
      rule: "routing_off",
      explanation: `Routing is switched off, so every call uses the pinned model (${tier.model}, ${tier.effort} effort).`,
      floorTier: floor.tier,
      engineTier: null,
      candidateTier: tier.name,
      switched: d.currentTier !== tier.name,
      estimate: null,
    };
  }

  // 2. hard ceiling
  if (f.spentUsd >= p.cost_ceiling_per_task_usd) {
    return out(0, "cost_ceiling", `This task has spent $${f.spentUsd.toFixed(2)}, over the $${p.cost_ceiling_per_task_usd} ceiling, so the cheapest allowed tier is used.`);
  }
  const softCeiling = f.spentUsd >= p.cost_ceiling_per_task_usd * p.cost_ceiling_soft_fraction;

  // 3. policy's own step-up signals
  const su = p.step_up;
  const tnh = p.top_not_helping;
  // After giving up on the top tier, "no progress" alone does not send the task straight back up.
  const progressSignalBlocked = tnh !== undefined && d.turnsSinceTopGiveUp !== undefined && d.turnsSinceTopGiveUp < tnh.cooldown_turns;
  const signal =
    f.consecutiveFailedCommands >= su.failed_commands_in_a_row ? `${f.consecutiveFailedCommands} failed commands in a row`
    : f.failingTestRuns >= su.failing_test_runs ? `${f.failingTestRuns} failing test runs`
    : f.maxSameFileEdits >= su.same_file_edits ? `the same file edited ${f.maxSameFileEdits} times`
    : f.turnsWithoutProgress >= su.turns_without_progress && !progressSignalBlocked ? `${f.turnsWithoutProgress} turns without progress`
    : null;
  if (signal && cur < top && f.turnsSinceSwitch >= 1) {
    return out(cur + 1, "step_up:signal", `Stepped up because of ${signal}.`);
  }

  // 3b. the strongest tier is not helping: stop paying for it (floors still hold)
  if (tnh && cur === top && cur > 0 && f.turnsWithoutProgress >= tnh.turns_without_progress && f.turnsSinceSwitch >= p.no_switch.min_turns_between_switches) {
    return out(cur - 1, "step_down:top_not_helping", `Stepped down to ${p.tiers[cur - 1].name}: ${f.turnsWithoutProgress} turns on the strongest tier without progress, so it is not paying for itself.`);
  }

  // 4. engine advice
  if (!d.advice || engineIdx < 0) return out(cur, "stay:no_advice", "No usable engine advice; staying.");
  if (d.advice.confidence < p.engine_min_confidence) {
    return out(cur, "stay:low_confidence", `The engine suggested ${d.advice.tier} with confidence ${d.advice.confidence.toFixed(2)}, below the ${p.engine_min_confidence} minimum; staying.`);
  }
  if (engineIdx === cur) return out(cur, "stay:engine_agrees", `The engine agrees with the current tier (${d.advice.reason}).`);

  if (engineIdx > cur) {
    if (softCeiling) return out(cur, "no_switch:soft_ceiling", `The engine asked for ${d.advice.tier}, but this task is past ${Math.round(p.cost_ceiling_soft_fraction * 100)}% of its cost ceiling; staying.`);
    const lat = d.recentLatencyMs[p.tiers[engineIdx].name];
    if (lat !== undefined && lat > p.latency_target_ms_per_call) {
      return out(cur, "no_switch:latency", `The engine asked for ${d.advice.tier}, but its recent calls took ${Math.round(lat / 1000)}s, over the ${p.latency_target_ms_per_call / 1000}s target; staying.`);
    }
    if (f.turnsSinceSwitch < p.no_switch.min_turns_between_switches) {
      return out(cur, "no_switch:too_soon", `The engine asked for ${d.advice.tier}, but the last switch was ${f.turnsSinceSwitch} turn(s) ago; staying.`);
    }
    return out(engineIdx, "engine_up", `Stepped up to ${d.advice.tier} on the engine's advice: ${d.advice.reason}.`);
  }

  // engine wants a cheaper tier: one step, only when step-down conditions hold
  if (f.cleanTurnsInARow < p.step_down.clean_turns_in_a_row) {
    return out(cur, "no_switch:not_clean", `The engine suggested a cheaper tier, but only ${f.cleanTurnsInARow} clean turn(s) in a row (need ${p.step_down.clean_turns_in_a_row}); staying.`);
  }
  if (f.turnsSinceSwitch < p.no_switch.min_turns_between_switches) {
    return out(cur, "no_switch:too_soon", `The engine suggested a cheaper tier, but the last switch was ${f.turnsSinceSwitch} turn(s) ago; staying.`);
  }
  const target = p.tiers[cur - 1];
  const est = d.estimate(target);
  const pays =
    !est.cacheWarmFrom ||
    (est.paybackCalls !== null && est.paybackCalls <= Math.min(p.no_switch.payback_horizon_calls, p.step_down.require_cache_cold_or_payback_within_calls));
  if (!pays) {
    return out(cur, "no_switch:payback", `A cheaper tier would cost $${est.premiumUsd.toFixed(4)} more on the next call to rebuild the cache and ${est.paybackCalls === null ? "never pays back" : `pays back only after ${est.paybackCalls} calls`}; staying.`, est);
  }
  return out(cur - 1, "step_down", `Stepped down to ${target.name} after ${f.cleanTurnsInARow} clean turns (${est.cacheWarmFrom ? `pays back in ${est.paybackCalls} call(s)` : "cache was already cold"}).`, est);
}
