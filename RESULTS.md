# Results: A, B and Best on the held-out tasks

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
| B | 0/5 | $0.00 | n/a (no task passed; $0.0207 for all five) | $0.0090 / $0.0088 / $0.0029 (all five, not per pass) | 83.6% | 1.9 s | 1.3 min | 0 (0 failover) |
| Best | 1/5 | $0.00 | $0.3318 | $0.0534 / $0.1582 / $0.1201 | 77.1% | 1.7 s | 2.9 min | 8 (0 failover) |

Best passed the one task A passed (copier-2646) and cost 16% less per passed task at list price. **That saving is
not shown to come from routing** (next sections): on copier both configurations ran Gemini Flash-Lite, and most of the
difference is how much of the prompt Google's implicit cache served. On the other four tasks together Best cost 3% more
than A ($0.2531 against $0.2446). B, the cheapest model alone, passed nothing.

Rebuild it with:

```bash
python scripts/results.py runs/A-heldout-20261211-155323 runs/A-heldout-rerun-20261211-161745 \
  runs/B-heldout-* runs/D-heldout-*
```

## Per task

Pass (✓) or fail (✗) by the task's own tests; reference cost at list price; wall-clock from Harbor's trial record.

| Task | A | B | Best |
|---|---|---|---|
| nesquena__hermes-webui-330_interface | ✗ · $0.0518 · 3.3 min | ✗ · $0.0069 · 3.6 min | ✗ · $0.0426 · 2.1 min |
| pyinfra-dev__pyinfra-1679_interface | ✗ · $0.0722 · 2.9 min | ✗ · $0.0028 · 4.7 min | ✗ · $0.0516 · 1.8 min |
| copier-org__copier-2646 | ✓ · $0.1515 · 5.8 min | ✗ · $0.0023 · 1.2 min | ✓ · $0.0787 · 4.5 min |
| olofk__fusesoc-776_interface | ✗ · $0.0649 · 3.6 min | ✗ · $0.0021 · 1.2 min | ✗ · $0.0658 · 2.9 min |
| sigma67__ytmusicapi-909_interface | ✗ · $0.0557 · 3.2 min | ✗ · $0.0067 · 1.3 min | ✗ · $0.0931 · 5.3 min |

Every trial of every configuration stopped at the 20-call cap. Which tests failed, per task: FAILURES.md.

Trials scored (the latest valid trial per task and configuration):

- A: `runs/A-heldout-20261211-155323/` (pyinfra-1679, fusesoc-776) and `runs/A-heldout-rerun-20261211-161745/` (hermes-webui-330,
  copier-2646, ytmusicapi-909). The first attempts at those three ended on a Gemini input-tokens-per-minute 429 that Pi does not
  retry (FAILURES.md F5). `scripts/results.py` flags them as infrastructure failures and they were re-run, not scored.
- B: `runs/B-heldout-20261211-204316/` (hermes-webui-330, pyinfra-1679; 2026-12-11 17:43–18:09 UTC) and, after the
  2026-12-12 00:00 UTC quota reset, one job per task: `runs/B-heldout-20261212-033222/` (copier-2646),
  `-033658/` (fusesoc-776), `-034029/` (ytmusicapi-909). Every trial valid on its first attempt.
- Best: one job per task, 2026-12-12 00:44–01:13 UTC: `runs/D-heldout-20261212-034407/` (hermes-webui-330),
  `-034832/` (pyinfra-1679), `-035239/` (copier-2646), `-035959/` (fusesoc-776), `-040530/` (ytmusicapi-909). Every
  trial valid on its first attempt; no failover.
- Which OpenRouter key each 2026-12-12 job used, and the free requests left before it: `runs/overnight-20261212.log`.
- Plugin, policy and adapter code is the same for B and Best (last change `bb7248a`, token pacing). A's first job
  (pyinfra-1679, fusesoc-776) ran just before that commit, without token pacing: KNOWN_GAPS.md.

## What the router did in Best

From `traces/D/` (106 decisions, one per model call, plus the aborted turn at the cap):

- **The same opening on every task.** Start on the standard tier (Gemini Flash-Lite, low effort); after 5 calls, step up
  to the frontier tier (same model, medium effort) on a stuck signal: "5 turns without progress" (copier, fusesoc,
  ytmusicapi) or "2 failed commands in a row" (hermes, pyinfra). On four tasks it then stayed at frontier to the cap.
  So Best was A with its first five calls at low effort.
- **One task used the cheap model.** On pyinfra-1679, after clean turns the router stepped down to standard (turn 11)
  and then to economy, Nemotron (turn 14), for 6 calls; the policy's "too soon after a switch" rule held it twice in
  between. At turn 20 the engine asked to go back up; that decision came after the cap and its call was aborted.
- **8 switches** in the receipts: 6 effort-only changes on Gemini (5 step-ups, 1 step-down), the Gemini → Nemotron
  switch, and the post-cap Nemotron → Gemini switch, which served no call.
- **No floor fired.** No tool call in any Best trial targeted an `auth/`, `payments/` or `migrations/` path (the
  words appear only in tool output, e.g. ytmusicapi's directory listing).
- **Every answered call was served by the model and effort the router decided** (`served_matches_decision`: 100 of 100).
- **Why copier cost less.** A's copier trial: 383K uncached input tokens and 206K cached. Best's: 97K uncached and
  520K cached, with slightly more output and reasoning tokens (13.6K vs 12.1K). Same model; the difference is what
  Google's implicit cache served, which the router does not control. This is a single trial, and caching on A's
  first-day runs was lower overall (68.5% against 77.1%).

## Where Best did worse than A

- **Tasks:** none lost. A passed only copier-2646; Best passed it too. Neither passed the other four, and Best failed
  the same tests as A on each of them (FAILURES.md).
- **ytmusicapi-909 cost 67% more** ($0.0931 against $0.0557) and took 5.3 min against 3.2. Best's conversation grew
  larger (181K uncached and 538K cached input tokens against 95K and 371K), which triggered three token-pacing waits
  of 44–50 s, and one call hit a Gemini 503 that Pi retried.
- **fusesoc-776 cost 1% more** ($0.0658 against $0.0649).
- **Across the four tasks neither passed, Best cost 3% more than A** ($0.2531 against $0.2446). The 16% saving per
  passed task comes entirely from copier-2646, and there from caching, not from a routing decision.
- **No measured saving from the cheap tier:** Best served 6 of its 100 calls on Nemotron, all on pyinfra, a task it failed.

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
