// Engine 2: logistic regression over session features only (never reads task text).
// P(needs the strongest tier) = sigmoid(w . x + b). The weights below are a
// hand-set prior; scripts/fit_logreg.py refits them from tuning-set traces
// (label = configuration B failed the task) and writes engines/logreg-weights.json.
import type { DecisionEngine, EngineAdvice, EngineInput, SessionFeatures } from "../types.js";

export interface LogRegWeights {
  version: string;
  bias: number;
  weights: Partial<Record<keyof SessionFeatures, number>>;
  /** probability cut points: below lo -> cheapest tier, above hi -> strongest */
  lo: number;
  hi: number;
}

export const DEFAULT_WEIGHTS: LogRegWeights = {
  version: "prior-0",
  bias: -1.2,
  weights: {
    consecutiveFailedCommands: 0.6,
    failingTestRuns: 0.7,
    maxSameFileEdits: 0.35,
    turnsWithoutProgress: 0.25,
    cleanTurnsInARow: -0.3,
    passingTestRuns: -0.4,
    filesTouched: 0.08,
  },
  lo: 0.3,
  hi: 0.65,
};

export function makeLogRegEngine(w: LogRegWeights = DEFAULT_WEIGHTS): DecisionEngine {
  return {
    name: "logreg",
    version: w.version,
    advise(input: EngineInput): EngineAdvice {
      let z = w.bias;
      const contrib: Record<string, number> = {};
      for (const [k, wk] of Object.entries(w.weights)) {
        const x = input.features[k as keyof SessionFeatures] as number;
        const c = (wk ?? 0) * Math.min(x, 10); // cap so one runaway counter can't dominate
        contrib[k] = Math.round(c * 1000) / 1000;
        z += c;
      }
      const p = 1 / (1 + Math.exp(-z));
      const tiers = input.tiers;
      const tier = p >= w.hi ? tiers[tiers.length - 1].name : p <= w.lo ? tiers[0].name : tiers[Math.min(1, tiers.length - 1)].name;
      // confidence = distance from the nearest cut point, scaled to 0.5..1
      const margin = p >= w.hi ? p - w.hi : p <= w.lo ? w.lo - p : Math.min(p - w.lo, w.hi - p);
      const confidence = Math.min(1, 0.5 + margin * 2);
      return {
        tier,
        confidence: Math.round(confidence * 1000) / 1000,
        reason: `estimated ${(p * 100).toFixed(0)}% chance the task needs the strongest tier`,
        detail: { p: Math.round(p * 1000) / 1000, ...contrib },
      };
    },
  };
}
