# Routing policy (v3.0.0)

The policy is one readable file, [`policy/router-policy.yaml`](policy/router-policy.yaml). The plugin loads it at session start and refuses to start if it is invalid. Every rule below is listed with the setting that controls it and the code that applies it. Line numbers refer to `plugin/src/` at the final commit.

An **engine** only gives advice: a tier and a confidence. The **policy** makes the decision. Rules are checked in the order below; the first rule that matches decides, and the sensitive-path floor (rule 9) is applied last and always wins.

## Model pool

| Tier | Model | Effort | Provider | Reference price per 1M tokens, input / output (checked 2026-12-11) |
|---|---|---|---|---|
| economy | `openrouter/nvidia/nemotron-3.5-lightning:free` | low | OpenRouter, free route | $0.025 / $0.10 (paid route's list price, set in `price_overrides`) |
| standard | `google/gemini-3.5-flash-lite` | low | Google AI Studio, free tier | $0.30 / $2.50 (Pi 1.8.0 catalog) |
| frontier | `google/gemini-3.5-flash-lite` | medium | Google AI Studio, free tier | $0.30 / $2.50 |

Price gap between the two models: 12× on input, 25× on output. Both providers are free tiers (`free_tier_providers: [google, openrouter]`), so actual spend is $0. Every call also gets a reference cost at the prices above. Configuration A pins Gemini 3.5 Flash-Lite at medium effort (`pinned`); configuration B pins the Nemotron model.

Why this pair: v2.0.0 used Gemini 3.6 Flash, whose free tier allows only 20 requests a day per project, too few for one held-out run. Flash-Lite's free tier is far larger. Against Flash-Lite, Nemotron 3.5 Super VL is only 2× cheaper on input, so the cheap model became Nemotron 3.5 Lightning. Both passed a ~40K-token tool-call probe on 2026-12-11 (`runs/probes/`). Best is configuration D: this policy with engine 1 (rules).

## Decision rules, in order

| # | Rule (trace label) | Setting in the policy file | What happens | Code |
|---|---|---|---|---|
| 0 | Validation | whole file | The plugin refuses to load a policy with no version, no tiers, an unknown tier name (`start_tier`, `subtasks.default_tier`, any `min_tier`), `engine_min_confidence` outside 0..1, or a ceiling ≤ 0. It also refuses a missing `step_up`, `step_down` or `no_switch` section, a key in them that is missing or not a number ≥ 0, and any unknown (misspelled) key in them. | `policy.ts:102` `validatePolicy` |
| 1 | Routing off (`routing_off`, `routing_off:launch_model`) | `routing_enabled`, `pinned` | With routing off, every call uses one model. In Harbor's pinned runs (A, B) Pi stays on the model it was launched with; with `/route off` it moves to `pinned`. No floors, no failover. | `policy.ts:239`; `index.ts:268` |
| 2 | Start tier (`start_tier`) | `start_tier: standard` | The first decision of a task places Pi on Gemini 3.5 Flash-Lite at low effort. This is labelled as a placement, not a switch. | `index.ts:282` |
| 3 | Hard cost ceiling (`cost_ceiling`) | `cost_ceiling_per_task_usd: 2.00` | Once a task's **reference** cost reaches $2.00, every call drops to the cheapest tier the floors allow. | `policy.ts:254` |
| 4 | Step up on failure signals (`step_up:signal`) | `step_up`: 2 failed commands in a row; 2 failing test runs; same file edited 4 times; 5 turns without progress | One tier up, whatever the engine says. Allowed past the soft ceiling. Needs at least 1 turn since the last switch. After any switch the counters restart, so the new model gets a fresh count. | `policy.ts:260`; `signals.ts:82` `onSwitch` |
| 5 | No usable advice (`stay:no_advice`, `stay:low_confidence`, `stay:engine_agrees`) | `engine_min_confidence: 0.6` | Advice below 0.6 confidence is logged and ignored. The rules engine's default at the start of a task has confidence 0.5, so it never moves Pi. | `policy.ts:272` |
| 6 | Engine asks for a stronger tier (`engine_up`) | `cost_ceiling_soft_fraction: 0.8`, `latency_target_ms_per_call: 45000`, `no_switch.min_turns_between_switches: 3` | Moves straight to the advised tier, unless the task is past 80% of the ceiling (`no_switch:soft_ceiling`), that tier's median latency over its last 5 calls is above 45 s (`no_switch:latency`), or the last switch was under 3 turns ago (`no_switch:too_soon`). | `policy.ts:279` |
| 7 | Engine asks for a cheaper tier (`step_down`) | `step_down.clean_turns_in_a_row: 4`, `no_switch.min_turns_between_switches: 3`, `step_down.require_cache_cold_or_payback_within_calls: 3`, `no_switch.payback_horizon_calls: 4` | One tier down at most, and only after 4 clean turns (`no_switch:not_clean`) and 3 turns since the last switch (`no_switch:too_soon`). If the current model's cache is warm, the switch-cost model must show it pays back within 3 calls; otherwise stay (`no_switch:payback`). | `policy.ts:291`, `:298`; `cost.ts` `estimateSwitch` |
| 8 | Provider cooling (`no_switch:provider_cooling`) | `failover.cooldown_seconds: 300` | A model that just failed over is not chosen again until its cooldown ends; Pi stays where it is. | `index.ts:276` |
| 9 | Sensitive-path floor (`floor:<pattern>`) | `sensitive_paths`: `**/payments/**` and `**/auth/**` → frontier; `**/migrations/**` → standard | Once a tool has touched a matching path, no rule and no engine can put Pi below that tier, including task text that claims the work is trivial. | `policy.ts:174` `floorFor`, `:217` |

## Provider errors and failover

| Error | What Pi does | What the router does (routing on only) | Code |
|---|---|---|---|
| 429 (rate or daily limit), 503 (overloaded) | Retries the call 3 times, waiting 2 s, 4 s, then 8 s (Pi 1.8.0 default `retry`) | After **2** errors in a row on one model (`failover.after_errors`), it moves to the nearest tier on the **other provider** (ties go to the stronger tier), rests the failed model for 300 s, and logs a `failover` event: from, to, error kind, count, reason. Pi's next retry goes to the new model. | `index.ts:322` (`message_end`), `:355`; `policy.ts:79` `errorKind`, `:87` `failoverTarget` |
| 413 (request too big) | Retries (Pi cannot tell it apart) | Fails over at **once**: retrying cannot help. | same |
| Other errors | Retries if Pi considers them retryable | No failover. The call is recorded as failed. | same |
| Both providers cooling | Retries | Logs `failover_unavailable` and stays. | same |

In pinned runs (A and B) there is no failover: a baseline must stay on its one model. A trial where every call failed with a provider error is counted as an infrastructure failure and re-run, not scored (`scripts/results.py`).

## Request pacing (all configurations)

| Rule | Setting | Code |
|---|---|---|
| Before each call, wait until the model has had fewer than N requests in the last 60 s. Failed attempts that Pi retries count too. Every wait is a `paced` trace event | `rate_limits_per_minute`: Gemini 3.5 Flash-Lite 12, Nemotron Lightning 16 (free tiers: 15 and 20) | `policy.ts:71` `paceDelayMs`, `:56` `tokenPaceDelayMs`; `index.ts:107` `pace()` |
| Pi's retry budget is the same for every configuration: 8 retries, waiting 4 s then doubling, each wait capped at 60 s. Pi 1.8.0's default of 3 retries gave up during bursts of Gemini 503s | Pi `settings.json` `retry`, written by the adapter | `harbor_agent/routed_pi.py` `PI_RETRY_SETTINGS` |
| Call cap: at most 20 **successful** model calls per task. Provider errors and retries do not count. The model is told its budget in the system prompt; at the cap the plugin aborts the run (`call_cap` event) | `MAX_TURNS=20` → `PI_ROUTER_MAX_CALLS` | `index.ts:242` (budget sentence), `:378` `turn_end`; `scripts/run_config.sh` |
| Applies with routing on and off, so A, B and Best run under the same limits. It is per process: two runs in parallel on one key are not coordinated (see FAILURES.md) | same | same |

## Cost accounting

| Figure | How it is computed | Where it is recorded |
|---|---|---|
| Reference cost | Tokens × list price: uncached input at the input price, or the cache-write price where the provider charges a write premium; cache reads at the cache-read price; output at the output price. Prices come from `price_overrides`, then Pi 1.8.0's catalog. | Every call's `usage` trace record (`reference_cost_usd`, `price_source`); receipt `reference_cost_usd` |
| Actual spend | $0 for calls to a `free_tier_providers` provider, otherwise the reference cost | `billed_usd` per call; receipt `actual_spend_usd` |
| Pi's own figure | Pi's catalog price, which is $0 for the `:free` model | `pi_reported_cost_usd` per call, kept for comparison |
| Switch cost (before a switch) | Next call if we stay vs if we switch: prefix × (cache read if warm, else write/input) + new tokens × write/input + output × output price; payback = premium ÷ per-call saving | The decision's `estimate` field (`cost.ts`) |

## Sub-tasks (level 2)

| Rule | Setting | Code |
|---|---|---|
| The `delegate` tool hands a written spec (goal, context, files, constraints, done-when) to a fresh Pi with no parent history | `subtasks.enabled: true` | `index.ts:456` |
| At most 4 per task; after that the tool tells the agent to do the work itself | `subtasks.max_per_task: 4` | `index.ts:468` |
| Children start on the economy tier, raised by any floor the spec's files or the session's touched paths imply; with routing off they use the pinned model | `subtasks.default_tier: economy` | `index.ts:482` |

## Engineer controls

| Command | Effect | Code |
|---|---|---|
| `/route` | Shows routing on/off, engine, policy version, current model and the last 5 decisions in plain words | `index.ts:422` |
| `/route off` / `/route on` | Off: pins `pinned` for the rest of the session. On: routing resumes | same |
| `/route receipt` | Calls, switches, model mix, actual spend, reference cost, failovers, cache hit rate | same |
| Picking a model by hand (Pi's `/model`, rule `manual_pin`) | Routing pauses: every later decision keeps the engineer's model (`manual_pin`, `manual_model_change` event, a notice in the UI) until `/route on`. Model changes the router makes itself, and Pi restoring a saved model, do not count | `index.ts:401` (`model_select`), `:270` |

## Engines (advice only)

| Engine | Inputs | Advice |
|---|---|---|
| 1, rules (`engines/rules.ts`): **used by Best** | Session signals; task text in the first two turns only | Repeated failures (4 failed commands, 2 failing test runs or 3 edits of one file) → frontier, 0.8. From turn 6, after 4 clean turns with a passing test run → economy, 0.7. Turns 0–1: hard words (race, regression, refactor…) → frontier, 0.7; easy words in a short task (typo, docs, rename…) → economy, 0.65; otherwise standard at 0.5, which is ignored. Otherwise hold, at 0.55, which is ignored. |
| 2, logistic regression (`engines/logreg.ts`) | Session signals only, never task text | P(needs the strongest tier) from hand-set weights (`prior-0`, never fitted: see KNOWN_GAPS.md). ≥ 0.65 → frontier, ≤ 0.30 → economy, else standard. |
