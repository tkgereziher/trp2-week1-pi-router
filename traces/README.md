# Decision traces

One JSONL record per routing decision, one file per trial, built from each trial's
`runs/<job>/<trial>/agent/router/router-trace.jsonl` by:

```bash
python scripts/merge_traces.py runs/A-heldout-20261211-155323 runs/A-heldout-rerun-20261211-161745 \
  runs/B-heldout-* runs/D-heldout-*
```

| Folder | Configuration |
|---|---|
| `D/` | **Best**: Pi + router, engine 1 (rules), policy v3.0.0 |
| `A/` | Pi pinned to Gemini 3.5 Flash-Lite (routing off) |
| `B/` | Pi pinned to Nemotron 3.5 Lightning `:free` (routing off) |

A and B run with routing off, so every decision is `routing_off:launch_model`. Their records still carry the
stay estimate the plugin computed before each call, which is how the cost model was checked on the baselines.

Files: `<task>__<trial>.decisions.jsonl`, plus `summary.json` per folder. Trials that `scripts/results.py` does not
score (infrastructure failures that were re-run) are kept, with `outcome.scored_in_results: false`; summaries count
only scored trials.

## One record

Written by the plugin **before** the call (`plugin/src/index.ts`, `turn_start`):

| Field | What |
|---|---|
| `decision_id`, `turn`, `level` | `level` is `call` (between LLM calls) or `subtask` (the `delegate` tool) |
| `engine.input.features` | Session signals the engine saw: prefix tokens, failed commands, test runs, same-file edits, turns without progress, clean turns, spend, turns since switch |
| `engine.output` | Advised tier, confidence, reason |
| `policy.rule`, `policy.explanation` | The rule that fired (POLICY.md) and the plain-words line `/route` shows |
| `policy.floor_tier` | Lowest tier the sensitive-path floors allowed |
| `from`, `to`, `switched_model`, `applied` | Model and effort before and after |
| `estimate` | Next call priced both ways: `stayUsd`, `switchUsd`, `premiumUsd`, `paybackCalls`, from `prefixTokens`, `cacheWarmFrom`/`cacheWarmTo` and `secondsSinceLastCall` (`plugin/src/cost.ts`) |
| `context_loss` | What a switch drops (thinking blocks, thought signatures, tool-call ids) |

Added by the merge **after** the run:

| Field | What |
|---|---|
| `usage[]` | Every call attempt under this decision: served model, `served_matches_decision`, provider-reported `input` / `cache_read` / `cache_write` / `output`, reference and billed cost, latency, stop reason, provider error |
| `events[]` | Failover, effort change, compaction, pacing and call-cap events until the next decision |
| `estimate_check` | The estimate against the first answered call: which side was taken (`stay`/`switch`), `predicted_usd` vs `actual_usd` (same list prices), `predicted_warm`, `predicted_cached_tokens` (the prefix if predicted warm, else 0) vs `actual_cached_tokens` (`cache_read`) |
| `outcome` | Verifier reward, `passed`, `scored_in_results` |

## Summaries

`summary.json`: decisions, rules fired, model switches by policy, effort changes, failovers, sub-task decisions,
`served_matches_decision` counts, and `estimate_vs_reported`: median and 10th/90th percentile of
actual ÷ predicted cost, a warm/cold × cached/not-cached table, and cached tokens predicted vs reported.
