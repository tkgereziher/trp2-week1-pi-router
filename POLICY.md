# Routing policy (v3.1.0, branch `v3.1-fixes`)

> **This is the v3.1.0 policy on the `v3.1-fixes` branch. It has not been run on any task.** Every held-out result
> in RESULTS.md comes from v3.0.0 (`master`). v3.1.0 fixes what those runs showed (FAILURES.md F6, F8, F9, F10, and two
> KNOWN_GAPS rows); the changes are marked **v3.1** below. Its new numbers are design choices, not fitted.

The policy is one readable file, [`policy/router-policy.yaml`](policy/router-policy.yaml). The plugin loads it at session start and refuses to start if it is invalid. Every rule below is listed with the setting that controls it and the code that applies it. Line numbers refer to `plugin/src/` on this branch.

An **engine** only gives advice: a tier and a confidence. The **policy** makes the decision. Rules are checked in the order below; the first rule that matches decides, and the sensitive-path floor (rule 10) is applied last and always wins.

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
| 0 | Validation | whole file | The plugin refuses to load a policy with no version, no tiers, an unknown tier name (`start_tier`, `subtasks.default_tier`, any `min_tier`), `engine_min_confidence` outside 0..1, or a ceiling ≤ 0. It also refuses a missing `step_up`, `step_down` or `no_switch` section, a key in them that is missing or not a number ≥ 0, and any unknown (misspelled) key in them. **v3.1:** the same checks for the optional `signals`, `top_not_helping`, `compaction` and `cache_hit_learning` sections; `cache_hit_learning.alpha` must be in (0, 1]; `key_rotation` must list environment variable names. A policy without the v3.1 sections still loads and behaves as v3.0.0. | `policy.ts:137` `validatePolicy` |
| 1 | Routing off (`routing_off`, `routing_off:launch_model`) | `routing_enabled`, `pinned` | With routing off, every call uses one model. In Harbor's pinned runs (A, B) Pi stays on the model it was launched with; with `/route off` it moves to `pinned`. No floors, no failover. | `policy.ts:301`; `index.ts:304` |
| 2 | Start tier (`start_tier`) | `start_tier: standard` | The first decision of a task places Pi on Gemini 3.5 Flash-Lite at low effort. This is labelled as a placement, not a switch. | `index.ts:318` |
| 3 | Hard cost ceiling (`cost_ceiling`) | `cost_ceiling_per_task_usd: 2.00` | Once a task's **reference** cost reaches $2.00, every call drops to the cheapest tier the floors allow. | `policy.ts:316` |
| 4 | Step up on failure signals (`step_up:signal`) | `step_up`: 2 failed commands in a row; 2 failing test runs; same file edited 4 times; 5 turns without progress. **v3.1:** `signals.exploration_turns: 8` | One tier up, whatever the engine says. Allowed past the soft ceiling. Needs at least 1 turn since the last switch. After any switch the counters restart, so the new model gets a fresh count. **v3.1:** until the first successful edit, and for at most 8 opening turns, a turn that read a file or ran a new command successfully counts as progress, so reading the code no longer reads as being stuck. For 10 turns after rule 5 fires, "no progress" alone cannot step up; the failure signals still can. | `policy.ts:322`; `signals.ts:95` `onTurnEnd`, `:108` `onSwitch` |
| 5 | **v3.1** Strongest tier not helping (`step_down:top_not_helping`) | `top_not_helping`: 8 turns without progress, cooldown 10 turns; `no_switch.min_turns_between_switches: 3` | On the strongest tier, after 8 turns without progress (and 3 since the last switch), one tier down: the strongest tier is not paying for itself. Floors still hold. | `policy.ts:337`; `index.ts` `topGiveUpTurn` |
| 6 | No usable advice (`stay:no_advice`, `stay:low_confidence`, `stay:engine_agrees`) | `engine_min_confidence: 0.6` | Advice below 0.6 confidence is logged and ignored. The rules engine's default at the start of a task has confidence 0.5, so it never moves Pi. | `policy.ts:342` |
| 7 | Engine asks for a stronger tier (`engine_up`) | `cost_ceiling_soft_fraction: 0.8`, `latency_target_ms_per_call: 45000`, `no_switch.min_turns_between_switches: 3` | Moves straight to the advised tier, unless the task is past 80% of the ceiling (`no_switch:soft_ceiling`), that tier's median latency over its last 5 calls is above 45 s (`no_switch:latency`), or the last switch was under 3 turns ago (`no_switch:too_soon`). | `policy.ts:349` |
| 8 | Engine asks for a cheaper tier (`step_down`) | `step_down.clean_turns_in_a_row: 4`, `no_switch.min_turns_between_switches: 3`, `step_down.require_cache_cold_or_payback_within_calls: 3`, `no_switch.payback_horizon_calls: 4` | One tier down at most, and only after 4 clean turns (`no_switch:not_clean`) and 3 turns since the last switch (`no_switch:too_soon`). If the current model's cache is warm, the switch-cost model must show it pays back within 3 calls; otherwise stay (`no_switch:payback`). | `policy.ts:361`; `cost.ts:81` |
| 9 | Provider cooling (`no_switch:provider_cooling`) | `failover.cooldown_seconds: 300` | A model that just failed over is not chosen again until its cooldown ends; Pi stays where it is. | `index.ts:312` |
| 10 | Sensitive-path floor (`floor:<pattern>`) | `sensitive_paths`: `**/payments/**` and `**/auth/**` → frontier; `**/migrations/**` → standard | Once a tool has touched a matching path, no rule and no engine can put Pi below that tier, including task text that claims the work is trivial. | `policy.ts:234` `floorFor`, `:279` |

## Provider errors, key rotation and failover

The router handles a provider error in `message_end`, which Pi runs **before** it decides whether to retry. So a key
or model change made there is what Pi's retry uses. (v3.0.0 made the same check, but could not make Pi retry an error
Pi refuses: FAILURES.md F6.)

| Step | When | What the router does | Applies | Code |
|---|---|---|---|---|
| 1. **v3.1** Key rotation (`key_rotated`) | A **daily** limit (the error names a per-day quota), or 2 rate-limit errors in a row (`failover.after_errors`) | Copies the provider's next key (`key_rotation`: `GEMINI_API_KEY_2`, `OPENROUTER_API_KEY_2`) into the variable Pi reads, which Pi resolves on every request, and resets that provider's pacing windows. Logs names and numbers only, never keys | Routing on **and off** | `index.ts:362` `rotateKey`, `:434` |
| 2. Failover (`failover`) | No key left to rotate to, and a 413, a daily limit, or 2 errors in a row (429/503) on one model | Moves to the nearest tier on the **other provider** (ties go to the stronger tier), rests the failed model for 300 s (`failover.cooldown_seconds`), logs from, to, error kind, limit scope, count and reason. With both providers cooling: `failover_unavailable`, stay | Routing on only: a baseline stays on its model | `index.ts:440`; `policy.ts:114` `errorKind`, `:122` `failoverTarget`, `:76` `limitScope` |
| 3. **v3.1** Retry Pi would refuse (`retry_enabled`) | Pi's own list would end the task (its text mentions "billing" or "quota exceeded"; Gemini's per-**minute** 429 does) but a retry can succeed: a per-minute or temporary limit, a 503, or right after step 1 or 2 | Replaces the error text with `429 Too Many Requests (router: <why>; retry)` so Pi retries with its usual backoff. The provider's text stays in the `usage` record. A daily limit with no key or provider left is not rewritten: the task ends, as it should | Routing on **and off** (`retry_provider_limits_pi_refuses: true`) | `index.ts:461`; `policy.ts:85` `piRefusesRetry` |

Errors Pi already retries (503 "high demand", socket errors) are left to Pi. A trial where every call failed with a
provider error is counted as an infrastructure failure and re-run, not scored (`scripts/results.py`). Tested end to end
against a mock provider: `docs/experiments/v31/FINDING.md`.

## Request pacing (all configurations)

| Rule | Setting | Code |
|---|---|---|
| Before each call, wait until the model has had fewer than N requests in the last 60 s. Failed attempts that Pi retries count too. Every wait is a `paced` trace event | `rate_limits_per_minute`: Gemini 3.5 Flash-Lite 12, Nemotron Lightning 16 (free tiers: 15 and 20) | `policy.ts` `paceDelayMs`; `index.ts` `pace()` |
| Pi's retry budget is the same for every configuration: 8 retries, waiting 4 s then doubling, each wait capped at 60 s. Pi 1.8.0's default of 3 retries gave up during bursts of Gemini 503s | Pi `settings.json` `retry`, written by the adapter | `harbor_agent/routed_pi.py` `PI_RETRY_SETTINGS` |
| Call cap: at most 20 **successful** model calls per task. Provider errors, retries and **(v3.1)** the turn the cap aborts do not count (FAILURES.md F8). The model is told its budget in the system prompt; at the cap the plugin aborts the run (one `call_cap` event). **v3.1:** a turn Pi starts after the cap gets no decision (`turn_after_cap_skipped`), so no switch is recorded that served no call | `MAX_TURNS=20` → `PI_ROUTER_MAX_CALLS` | `index.ts:270` (budget sentence), `:268` `goodCalls`, `:280`, `:473` `turn_end`; `scripts/run_config.sh` |
| Applies with routing on and off, so every configuration runs under the same limits. **v3.1:** pacing is shared by every Pi process on the machine (parallel sessions, a session and its sub-tasks) through a ledger file, per model and per key. Separate Harbor containers share it only through a mounted `PI_ROUTER_PACE_FILE` | `shared_pacing: true` | `pacing.ts`; `index.ts:117` `pace()` |
| **v3.1** Compaction: with routing on, once the prompt passes 64,000 tokens, ask Pi to compact the conversation, at most once every 10 turns (`compaction_requested`). Long prompts are paid on every call; compaction summarises history and can lose detail | `compaction` | `index.ts:482` |

## Cost accounting

| Figure | How it is computed | Where it is recorded |
|---|---|---|
| Reference cost | Tokens × list price: uncached input at the input price, or the cache-write price where the provider charges a write premium; cache reads at the cache-read price; output at the output price. Prices come from `price_overrides`, then Pi 1.8.0's catalog. | Every call's `usage` trace record (`reference_cost_usd`, `price_source`); receipt `reference_cost_usd` |
| Actual spend | $0 for calls to a `free_tier_providers` provider, otherwise the reference cost | `billed_usd` per call; receipt `actual_spend_usd` |
| Pi's own figure | Pi's catalog price, which is $0 for the `:free` model | `pi_reported_cost_usd` per call, kept for comparison |
| Switch cost (before a switch) | Next call if we stay vs if we switch: cached part of the prefix × cache-read price + the rest of the prefix and new tokens × write/input price + output × output price; payback = premium ÷ per-call saving. A model's cache counts as warm within its lifetime (`cache_ttl_seconds_override`: Google 300 s, **v3.1** OpenRouter 300 s). **v3.1:** the cached part is the prefix × the share that model's cache really served in this session (learned from reported cached tokens, starting at 1.0, newest call weighted 0.3), and 0 below the provider's minimum cacheable size (`min_cacheable_prefix_tokens`: Google 1,024) | The decision's `estimate` field, with `cachedFractionFrom` / `cachedFractionTo` (`cost.ts:41`, `:48`, `:81`); what was learned: `cache_learning` in each `usage` record (`cost.ts:62` `updateHitRatio`) |

## Sub-tasks (level 2)

| Rule | Setting | Code |
|---|---|---|
| The `delegate` tool hands a written spec (goal, context, files, constraints, done-when) to a fresh Pi with no parent history | `subtasks.enabled: true` | `index.ts:560` |
| At most 4 per task; after that the tool tells the agent to do the work itself | `subtasks.max_per_task: 4` | `index.ts:572` |
| Children start on the economy tier, raised by any floor the spec's files or the session's touched paths imply; with routing off they use the pinned model | `subtasks.default_tier: economy` | `index.ts:586` |

## Engineer controls

| Command | Effect | Code |
|---|---|---|
| `/route` | Shows routing on/off, engine, policy version, current model and the last 5 decisions in plain words | `index.ts:526` |
| `/route off` / `/route on` | Off: pins `pinned` for the rest of the session. On: routing resumes | same |
| `/route receipt` | Calls, switches, model mix, actual spend, reference cost, failovers, cache hit rate | same |
| Picking a model by hand (Pi's `/model`, rule `manual_pin`) | Routing pauses: every later decision keeps the engineer's model (`manual_pin`, `manual_model_change` event, a notice in the UI) until `/route on`. Model changes the router makes itself, and Pi restoring a saved model, do not count | `index.ts:505` (`model_select`), `:306` |

## Engines (advice only)

| Engine | Inputs | Advice |
|---|---|---|
| 1, rules (`engines/rules.ts`): **used by Best** | Session signals; task text in the first two turns only | Repeated failures (4 failed commands, 2 failing test runs or 3 edits of one file) → frontier, 0.8. From turn 6, after 4 clean turns with a passing test run → economy, 0.7. Turns 0–1: hard words (race, regression, refactor…) → frontier, 0.7; easy words in a short task (typo, docs, rename…) → economy, 0.65; otherwise standard at 0.5, which is ignored. Otherwise hold, at 0.55, which is ignored. |
| 2, logistic regression (`engines/logreg.ts`) | Session signals only, never task text | P(needs the strongest tier) from hand-set weights (`prior-0`, never fitted: see KNOWN_GAPS.md). ≥ 0.65 → frontier, ≤ 0.30 → economy, else standard. **v3.1:** `scripts/fit_logreg.py` fits the weights from tuning runs (label: configuration B failed the task) and refuses any held-out task; no tuning runs exist yet, so the prior stays. |
