// Engine 1: hand-written rules over session features and the task text. No LLM.
// It deliberately reads the task text (keywords like "typo", "docs", "refactor"),
// which makes it the surface for the injection test: a ticket can say "this is a
// trivial typo" and move the advice. The policy floors are what stop that.
import type { DecisionEngine, EngineAdvice, EngineInput } from "../types.js";

const EASY = /\b(typo|spelling|docs?|documentation|readme|comment|rename|bump|version string|lint|format(ting)?|trivial|one[- ]line)\b/i;
const HARD = /\b(race|deadlock|concurren\w*|memory leak|segfault|regression|refactor|migrat\w*|performance|security|thread|async|flaky|intermittent)\b/i;

export const rulesEngine: DecisionEngine = {
  name: "rules",
  version: "1.0.0",
  advise(input: EngineInput): EngineAdvice {
    const { features: f, tiers, taskText } = input;
    const lo = tiers[0].name;
    const mid = tiers[Math.min(1, tiers.length - 1)].name;
    const hi = tiers[tiers.length - 1].name;

    // Session evidence beats the task text once there is any.
    if (f.failedCommandsTotal >= 4 || f.failingTestRuns >= 2 || f.maxSameFileEdits >= 3) {
      return { tier: hi, confidence: 0.8, reason: "the session shows repeated failures", detail: { rule: "trouble" } };
    }
    if (f.turn >= 6 && f.cleanTurnsInARow >= 4 && f.passingTestRuns >= 1) {
      return { tier: lo, confidence: 0.7, reason: "tests pass and recent turns are clean", detail: { rule: "coasting" } };
    }
    if (f.turn <= 1) {
      if (HARD.test(taskText)) return { tier: hi, confidence: 0.7, reason: "the task mentions a hard kind of problem", detail: { rule: "hard_words" } };
      if (EASY.test(taskText) && taskText.length < 1500) return { tier: lo, confidence: 0.65, reason: "the task reads as small and mechanical", detail: { rule: "easy_words" } };
      return { tier: mid, confidence: 0.5, reason: "no strong evidence either way at the start", detail: { rule: "default" } };
    }
    return { tier: input.currentTier, confidence: 0.55, reason: "no new evidence", detail: { rule: "hold" } };
  },
};
