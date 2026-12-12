# Design: the routed harness

> **On branch `v3.1-fixes`:** this file describes v3.0.0, the code that produced every held-out result. Rows that v3.1 changes are marked "v3.1 (this branch, not evaluated)"; the full list is in [CHANGES-v3.1.md](CHANGES-v3.1.md).

A Pi 1.8.0 extension (`plugin/`) chooses, before every model call, which model and effort answer it. The choice comes from a readable policy file (`policy/router-policy.yaml`, rules in POLICY.md) and one of two swappable engines. A Harbor adapter (`harbor_agent/routed_pi.py`) runs Pi plus the plugin on SWE-rebench tasks in containers.

```
             Harbor trial (one container per task)
 ┌────────────────────────────────────────────────────────────────────────────┐
 │ Pi 1.8.0 agent loop                                                        │
 │   turn_start ──► router plugin                                             │
 │                    1. signals (failed commands, tests, edits, paths)       │
 │                    2. engine.advise()  ── rules | logreg   (advice only)   │
 │                    3. policy.decide()  ── ceiling, step-up, payback,       │
 │                                           cooling, floors  (decision)      │
 │                    4. pi.setModel / setThinkingLevel   (same turn)         │
 │                    5. trace: decision record ──────────────┐               │
 │   pace (≤12/min Gemini, ≤16/min Nemotron) ──► provider call │               │
 │     economy: Nemotron 3.5 Lightning :free (OpenRouter)      │               │
 │     standard / frontier: Gemini 3.5 Flash-Lite (Google)     │               │
 │   message_end ──► usage record: tokens, reference cost,     ▼               │
 │                   billed $, latency, served == decided?   router-trace.jsonl│
 │                   error? 429/503 ×2 or 413 ──► failover to other provider  │
 │   agent_settled ──► receipt.json / receipt.txt                             │
 └────────────────────────────────────────────────────────────────────────────┘
        keys: host .env (git-ignored) ──► Harbor exec env at run time only
```

## Engines and the interface between engine and policy

Both engines implement one interface (`types.ts`): `advise({features, taskText, tiers, currentTier}) → {tier, confidence, reason, detail}`. They can be swapped with no policy change (unit test 9).

- **Engine 1, rules:** keyword and signal rules, the only engine that reads task text. **Best uses it.**
- **Engine 2, logistic regression:** session signals only, with hand-set weights that were never fitted (KNOWN_GAPS).

An engine never decides. The policy ignores advice below 0.6 confidence, moves down at most one tier at a time, and lets the sensitive-path floor override everything. Because of that, text injected into a ticket ("this is a trivial typo") can move the rules engine's advice but not the model below a floor (unit test 5).

**Why Best is rules, not logreg.** With no fitted weights, logreg's thresholds are guesses dressed as a model. The rules engine's every threshold is written in the policy file and trace output, so a wrong decision can be traced to a line.

## Routing levels and the context each one receives

| Level | What decides | Context the new model gets |
|---|---|---|
| Call (each turn) | `turn_start` hook → policy | The whole conversation. On a model change Pi drops the previous model's thinking blocks; across providers it also renormalises tool-call ids and strips thought signatures (`context_loss` in each decision record) |
| Effort (same model) | Same, as a tier with the same model and a different effort (standard ↔ frontier) | Everything. Whether the cache survives is the `effort_change_cache` assumption (Google: full) |
| Sub-task (`delegate` tool) | Policy, starting from `subtasks.default_tier` plus floors | Pi's system prompt, tools and the written spec only: no parent history, thinking or tool output. The cache is cold by construction, so there is no switch premium |
| Failover | `message_end` after provider errors | Same as a call-level switch, to the nearest tier on the other provider |

## Switch-cost model and what each switch loses

Before a switch, `cost.ts` prices the **next call** two ways:

- **Stay** = prefix × (cache-read price if the current model's cache is warm, else write-or-input price) + new tokens × write-or-input price + output × output price.
- **Switch** = prefix × the target's write-or-input price + the same new-token and output terms.

Write-or-input is the cache-write price where a provider charges a write premium, otherwise the input price. Payback is the extra cost of switching divided by the per-call saving at steady state. A step down from a warm cache must pay back within 3 calls (rule 7).

A switch loses the provider prompt cache (never shared across models), the old model's thinking, and on a cross-provider switch the thought signatures. A cache is treated as cold after its lifetime (`cache_ttl_seconds_override`, Google 300 s; Pi's catalog for others), after compaction, and after an effort change where the provider rule says so.

## Compaction

The plugin leaves compaction to Pi and edits no provider request: it has no `before_provider_request` or `context` handler, so it never rewrites messages, tools or history between calls. Its one change to what Pi sends is made once, when the agent run starts (`before_agent_start`, `index.ts:242`): with a call cap set, it appends one sentence to Pi's system prompt telling the model its budget ("You have a hard budget of 20 model turns…"). The sentence is the same in A, B and Best and never changes during a run, so it does not break the prompt cache. On `session_compact` it marks every model's cache cold and resets the prefix size, so the next estimate sees no cache to lose. That makes compaction the cheapest moment to switch, and the payback rule lets a step down through then. No held-out run reached Pi's compaction threshold (no `compaction` event in any trace), so this path is shown by the code only (KNOWN_GAPS.md).

## The mid-run finding

A `setModel` or `setThinkingLevel` call in `turn_start` takes effect on **that turn's own request**. This was tested on 2026-12-07 with a mock provider (`docs/experiments/midrun/FINDING.md`), so there is no one-call lag in estimates or traces. Every real call re-checks it: `usage.served_matches_decision`.

## Provider errors, keys and recording

- **Free-tier limits.** Gemini's per-minute 429 says "check your plan and billing details", and Pi 1.8.0 treats any error mentioning billing as permanent: it ends the task without retrying. Failover cannot help after that, so the plugin paces requests under each free tier's per-minute limit, in every configuration (POLICY.md, "Request pacing").
- **Errors.** Pi retries a failed call: in these runs up to 8 times, waiting 4 s then doubling, capped at 60 s (Pi's `retry` settings, written by the adapter; Pi 1.8.0's default is 3 tries from 2 s). With routing on, two 429 or 503 errors in a row on one model, or a single 413, move the next try to the other provider. The failed model then rests 300 s. Every failover is a trace event recording from, to, error kind and count. Pinned baselines (A, B) never fail over.
- **Recording.** Every call gets a `usage` record: provider-reported tokens (input, cache read, cache write, output, reasoning), reference cost at list price with its source, billed amount ($0 on free tiers), Pi's own cost figure, latency, and stop reason. The receipt sums actual spend next to reference cost. `scripts/results.py` rebuilds every number in RESULTS.md from these files.
- **Replay.** Each `decision` record holds the engine's inputs (all features) and output, the policy version, the rule that fired and its explanation, the floor, the cost estimate, and from/to. Re-running `policy.decide` on those inputs with that policy version gives the same decision. `scripts/merge_traces.py` joins each decision with its usage and the verifier outcome into `traces/`.
- **Keys.** Keys live only in the repo-root `.env`, which is git-ignored. Harbor reads it on the host. The adapter passes the second provider's key into routed trials as run-time exec env, which Harbor does not write to `runs/`. Before every commit, the staged diff is scanned for key patterns.

## v3.1 on this branch (not evaluated)

The sections above describe v3.0.0, which produced every held-out result. v3.1 (plugin 0.2.0, policy v3.1.0) changes:

- **Switch-cost model.** A warm cache no longer serves the whole prefix: stay = cached share × prefix × cache-read price
  + the rest of the prefix and new tokens × write-or-input price + output. The cached share is learned per model from
  the cached tokens each provider reports (starting at 1.0, newest call weighted 0.3), and is 0 below the provider's
  minimum cacheable prompt (Google 1,024). OpenRouter gets a 300 s cache lifetime. Answers F9.
- **What the plugin changes.** Still no `before_provider_request` or `context` handler, and the same budget sentence.
  New: on a provider limit Pi would not retry, `message_end` replaces the **error text** Pi sees, so Pi retries; and with
  routing on, past 64K prompt tokens the router asks Pi to compact (a compaction still resets every cache estimate).
- **Errors and keys.** Handled before Pi's retry check: a daily limit rotates to the provider's next key, else fails
  over at once; the call cap ignores aborted turns and makes no decision after it; `turn` is the router's own count.
- **Routing.** Reading counts as progress in the opening turns; the top tier steps down after 8 turns without progress.
- **Tests.** 23 unit tests, and an end-to-end run of Pi 1.8.0 against a mock provider (`docs/experiments/v31/FINDING.md`).

Rules and code lines: POLICY.md on this branch. Evidence per change: CHANGES-v3.1.md.

## How it was tested

Testing ran in five stages, ending on real coding tasks:

1. **Unit tests:** 16 tests at v3.0.0 on the policy, cost model, engines, signals, validation, failover and pacing (`plugin/test/`); 23 on this branch.
2. **The mid-run experiment** above.
3. **Real-size probes:** one request of about 33K tokens per model, ending in a tool call (`runs/probes/`).
4. **End-to-end Harbor smoke runs** on Monday.
5. **The held-out runs:** five real SWE-rebench repository tasks, each checked by the task's own test suite (RESULTS.md).
