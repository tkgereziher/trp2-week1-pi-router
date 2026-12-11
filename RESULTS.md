# Results: A, B and Best on the held-out tasks

> **DRAFT.** A is final. B and Best rows are filled from the 2026-12-11/12 runs; every `⏳` cell is still pending
> and must be replaced by the output of `scripts/results.py` before submission.

Held-out ids: the five in [HELDOUT.md](HELDOUT.md), unchanged. Nothing else is reported here: no tuning runs, no
aborted runs (`runs/aborted/`, see its README), no Monday smoke runs.

| Config | What runs |
|---|---|
| **A** | Pi 1.8.0 pinned to Gemini 3.5 Flash-Lite (Google AI Studio), medium effort: the strongest model in the pool at default effort |
| **B** | Pi 1.8.0 pinned to Nemotron 3.5 Lightning `:free` (OpenRouter): the cheapest model in the pool |
| **Best** | Pi 1.8.0 + this plugin, engine 1 (rules), policy v3.0.0 (configuration D in `configs/`) |

Every configuration ran under the same limits: one sample per task, at most **20 successful model calls per task**,
the same request pacing and the same Pi retry budget (POLICY.md, "Request pacing"). Why: KNOWN_GAPS.md.

## The table

| Config | Passed | Actual spend | Reference cost per passed task | of which cached in / uncached in / output | Cache hit rate | Median latency per LLM call | Median wall-clock per task | Switches |
|---|---|---|---|---|---|---|---|---|
| A | 1/5 | $0.00 | $0.3960 | $0.0478 / $0.2199 / $0.1284 | 68.5% | 2.8 s | 3.3 min | 0 (0 failover) |
| B | ⏳/5 | $0.00 | ⏳ | ⏳ | ⏳ | ⏳ | ⏳ | 0 (0 failover) |
| Best | ⏳/5 | $0.00 | ⏳ | ⏳ | ⏳ | ⏳ | ⏳ | ⏳ |

Rebuild it with:

```bash
python scripts/results.py runs/A-heldout-20261211-155323 runs/A-heldout-rerun-20261211-161745 \
  runs/B-heldout-* runs/D-heldout-*
```

## Per task

Pass (✓) or fail (✗) by the task's own tests; reference cost at list price; wall-clock from Harbor's trial record.

| Task | A | B | Best |
|---|---|---|---|
| nesquena__hermes-webui-330_interface | ✗ · $0.0518 · 3.3 min | ⏳ | ⏳ |
| pyinfra-dev__pyinfra-1679_interface | ✗ · $0.0722 · 2.9 min | ⏳ | ⏳ |
| copier-org__copier-2646 | ✓ · $0.1515 · 5.8 min | ⏳ | ⏳ |
| olofk__fusesoc-776_interface | ✗ · $0.0649 · 3.6 min | ⏳ | ⏳ |
| sigma67__ytmusicapi-909_interface | ✗ · $0.0557 · 3.2 min | ⏳ | ⏳ |

Trials scored (the latest valid trial per task and configuration):

- A: `runs/A-heldout-20261211-155323/` (pyinfra-1679, fusesoc-776) and `runs/A-heldout-rerun-20261211-161745/` (hermes-webui-330,
  copier-2646, ytmusicapi-909). The first attempts at those three ended on a Gemini input-tokens-per-minute 429 that Pi does not
  retry (FAILURES.md F5). `scripts/results.py` flags them as infrastructure failures and they were re-run, not scored.
- B: ⏳
- Best: ⏳

## Where Best did worse than A

⏳ Filled in plainly from the per-task table: every task A passed and Best failed, and every figure where Best is worse.

## How to read these numbers

- **Five tasks, one run each.** One trial flipping moves a pass rate by 20 points. Differences of one task between
  configurations are inside run-to-run noise; this table cannot show a drop of a few points either way.
- **Every A trial stopped at the 20-call cap** (`call_cap` event with `good_calls: 20` in each trace). A's four failures mean
  "not solved within 20 calls", not "unsolvable by this model". The cap is the same for B and Best.
- **Actual spend is $0** for every configuration: both providers are free tiers. **Reference cost** is what the same
  tokens would cost at published list prices. Nemotron's `:free` route is listed at $0, so its reference price is the paid
  route's ($0.025 / $0.10 per 1M), labelled `price_source` in every record.

## How each figure is computed

All from the router's per-call `usage` records (`<trial>/agent/router/router-trace.jsonl`) and Harbor's `result.json`,
by `scripts/results.py`. Calls that ended in a provider error, and the one turn per trial that the call cap aborts
(0 output tokens, FAILURES.md F8), are excluded from cost, cache and latency figures.

| Figure | Definition |
|---|---|
| Passed | Trials whose verifier reward is 1.0, out of the five held-out ids |
| Actual spend | Sum of `billed_usd`: $0 on `free_tier_providers` |
| Reference cost per passed task | Total reference cost of all five trials ÷ tasks passed. Failed tasks' tokens count: they are what a passed task costs |
| Split | Uncached input: `input` × input price + `cache_write` × write price (input price where no write premium). Cached input: `cache_read` × cache-read price. Output: `output` × output price. Prices: policy `price_overrides`, then Pi 1.8.0's catalog |
| Cache hit rate | `cache_read` ÷ (`input` + `cache_read` + `cache_write`), over all successful calls of the configuration |
| Median latency per LLM call | Median `latency_ms` over all successful calls |
| Median wall-clock per task | Median over the five trials of Harbor's agent execution time |
| Switches | Model or effort changes the router applied (receipt `switches`), with failovers counted separately |
