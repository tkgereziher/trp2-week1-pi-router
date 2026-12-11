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

export function callCostUsd(p: Prices, shape: CallShape, warm: boolean): number {
  const prefixRate = warm ? p.cacheRead : writeOrInput(p);
  return (shape.prefixTokens * prefixRate + shape.newInputTokens * writeOrInput(p) + shape.outputTokens * p.output) / M;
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
  const stayUsd = callCostUsd(from, shape, warmFrom);
  const switchUsd = callCostUsd(to, shape, warmTo);
  const steadyFrom = callCostUsd(from, shape, true);
  const steadyTo = callCostUsd(to, shape, true);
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
