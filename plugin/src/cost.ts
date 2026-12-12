// Switch-cost model. Prices the NEXT call if we stay vs if we switch, from the
// current prefix size, whether each model's cache is still warm, and prices.
//
//   stay   = prefix * (warm ? cacheRead : writeOrInput(from)) + newIn * writeOrInput(from) + out * output(from)
//   switch = prefix * writeOrInput(to)                        + newIn * writeOrInput(to)   + out * output(to)
//
// writeOrInput = cacheWrite if the provider charges a write premium, else input
// (OpenAI/Gemini implicit caching bill the first write as ordinary input).
// New input tokens are priced as cache writes too: Pi puts the cache breakpoint at the end of
// the prompt, so on Anthropic every new token is written to the cache at the write premium
// (Monday finding, runs/monday-pi-sonnet: reported cacheWrite > 0 on every call).
//
// v3.1: a warm cache is not assumed to serve the whole prefix. The share it serves is learned in
// the session from what the provider reports (cache.hitRatio, see updateHitRatio), and prompts below
// the provider's minimum cacheable size are priced as uncached. FAILURES.md F9: on the held-out
// baselines Gemini cached less than "warm" implied and OpenRouter cached when "cold" was assumed.
import type { CacheState, CostEstimate, Prices } from "./types.js";

const M = 1_000_000;

export function writeOrInput(p: Prices): number {
  return p.cacheWrite > 0 ? p.cacheWrite : p.input;
}

export function isWarm(model: string, prices: Prices, cache: CacheState, now: number): boolean {
  const last = cache.lastCallAt[model];
  if (last === undefined || prices.cacheTtlSec <= 0) return false;
  const inv = cache.invalidatedAt[model];
  if (inv !== undefined && inv >= last) return false;
  return (now - last) / 1000 < prices.cacheTtlSec;
}

export interface CallShape {
  prefixTokens: number;
  newInputTokens: number;
  outputTokens: number;
}

/** Share of the prefix expected from cache on `model` if its cache is warm: the learned hit ratio
 *  (prior 1.0), or 0 below the provider's minimum cacheable prompt size. */
export function cachedFraction(model: string, p: Prices, cache: CacheState, prefixTokens: number): number {
  if (prefixTokens < (p.minCacheableTokens ?? 0)) return 0;
  const h = cache.hitRatio?.[model];
  return h === undefined ? 1 : Math.min(1, Math.max(0, h));
}

/** `hit` = share of the prefix read from cache when warm (default 1: the whole prefix). */
export function callCostUsd(p: Prices, shape: CallShape, warm: boolean, hit = 1): number {
  const cached = warm ? shape.prefixTokens * hit : 0;
  const uncached = shape.prefixTokens - cached;
  return (cached * p.cacheRead + uncached * writeOrInput(p) + shape.newInputTokens * writeOrInput(p) + shape.outputTokens * p.output) / M;
}

/**
 * Learns how much of the prompt a provider really serves from cache. Called after each answered call
 * with the warmth predicted before it, the previous prompt size on that model, and the reported
 * cache_read tokens. Only predicted-warm calls on a cacheable prefix teach the ratio; a predicted-cold
 * call that still reports cached tokens means the lifetime assumption is too short, so the ratio is
 * learned from it too (the model will then call that provider warm within its lifetime).
 * Returns the observation used, or null if the call taught nothing.
 */
export function updateHitRatio(
  cache: CacheState,
  model: string,
  predictedWarm: boolean,
  prevPrefix: number | undefined,
  cacheRead: number,
  minCacheable: number,
  alpha: number,
  prior = 1,
): number | null {
  if (!prevPrefix || prevPrefix < Math.max(1, minCacheable)) return null;
  if (!predictedWarm && cacheRead <= 0) return null;
  const obs = Math.min(1, cacheRead / prevPrefix);
  cache.hitRatio ??= {};
  const old = cache.hitRatio[model] ?? prior;
  cache.hitRatio[model] = (1 - alpha) * old + alpha * obs;
  return obs;
}

export function estimateSwitch(
  fromModel: string,
  toModel: string,
  from: Prices,
  to: Prices,
  shape: CallShape,
  cache: CacheState,
  now: number,
): CostEstimate {
  const warmFrom = isWarm(fromModel, from, cache, now);
  const warmTo = fromModel === toModel ? warmFrom : isWarm(toModel, to, cache, now);
  const hitFrom = cachedFraction(fromModel, from, cache, shape.prefixTokens);
  const hitTo = cachedFraction(toModel, to, cache, shape.prefixTokens);
  const stayUsd = callCostUsd(from, shape, warmFrom, hitFrom);
  const switchUsd = callCostUsd(to, shape, warmTo, hitTo);
  const steadyFrom = callCostUsd(from, shape, true, hitFrom);
  const steadyTo = callCostUsd(to, shape, true, hitTo);
  const steady = steadyFrom - steadyTo;
  const premium = switchUsd - stayUsd;
  let payback: number | null;
  if (premium <= 0) payback = 0;
  else if (steady <= 0) payback = null;
  else payback = Math.ceil(premium / steady);
  const last = cache.lastCallAt[fromModel];
  return {
    prefixTokens: shape.prefixTokens,
    fromModel,
    toModel,
    cacheWarmFrom: warmFrom,
    cacheWarmTo: warmTo,
    secondsSinceLastCall: last === undefined ? null : Math.round((now - last) / 1000),
    stayUsd: round6(stayUsd),
    switchUsd: round6(switchUsd),
    premiumUsd: round6(premium),
    steadySavingPerCallUsd: round6(steady),
    paybackCalls: payback,
    cachedFractionFrom: warmFrom ? round6(hitFrom) : 0,
    cachedFractionTo: warmTo ? round6(hitTo) : 0,
  };
}

/** Actual cost of a call from provider-reported usage. */
export function actualCostUsd(
  p: Prices,
  u: { input: number; output: number; cacheRead: number; cacheWrite: number },
): number {
  return (u.input * p.input + u.output * p.output + u.cacheRead * p.cacheRead + u.cacheWrite * writeOrInput(p)) / M;
}

function round6(x: number): number {
  return Math.round(x * 1e6) / 1e6;
}
