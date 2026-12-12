# Claims

> **On branch `v3.1-fixes`:** this file describes v3.0.0, the code that produced every held-out result. Rows that v3.1 changes are marked "v3.1 (this branch, not evaluated)"; the full list is in [CHANGES-v3.1.md](CHANGES-v3.1.md).

No claim reaches beyond the five held-out tasks.

Each claim has a confidence and the file that backs it. **High**: the evidence directly shows it, and I re-checked it.
**Medium**: the evidence shows it on a small sample, or rests on an assumption named in the claim. **Low**: suggested,
not shown. Unit test numbers refer to `plugin/test/` in file order (16 tests at v3.0.0, the order these numbers use; 23 on this branch, the first 16 unchanged).

## The plugin does what the brief requires

| # | Claim | Confidence | Evidence |
|---|---|---|---|
| 1 | The policy decides and the engines only advise. Two engines (rules, logistic regression) share one interface and swap with no policy change | High | `plugin/src/types.ts` (interface), `plugin/src/policy.ts` `decide`; unit test 9 |
| 2 | No engine answer and no task text can put Pi below a sensitive-path floor: floors are applied after the engine's advice | High (code and tests). **Not exercised on held-out runs:** no tool call in A, B or Best targeted an `auth/`, `payments/` or `migrations/` path (the words appear only in tool output, e.g. ytmusicapi-909's directory listing), and no Best decision has a floor above economy | `policy.ts` floor step, applied last; unit tests 4 and 5 (injected "trivial typo" text) |
| 3 | Every policy rule in POLICY.md has code behind it, every rule the code applies is in POLICY.md (with the line that applies it), and a misspelled or missing switch key stops the plugin from loading | High | POLICY.md cites each rule's code; unit test 12 |
| 4 | A model or effort change made in `turn_start` takes effect on that same turn's request, not one call later | High: on the mock provider, and on real calls in Best: 100 of 100 answered calls were served by the decided model and effort, including the 6 calls after the Gemini → Nemotron switch | `docs/experiments/midrun/FINDING.md`; `traces/D/summary.json` (`served_matches_decision`) |
| 5 | The plugin loads and records in Harbor runs, with routing off (A, B) and on (Best) | High | `plugin_loaded` event in every held-out trace, e.g. `runs/A-heldout-rerun-20261211-161745/copier-org__copier-2646__GFeYryp/agent/router/router-trace.jsonl` line 1 |
| 6 | The receipt reports model mix, actual spend, reference cost, cache hit rate and the cost of staying pinned to A's model, labelled as an estimate | High | `receipt.txt` in every trial's `agent/router/`; `index.ts` receipt code |
| 7 | One command turns routing off: `/route off` (or `PI_ROUTER_OFF=1` at launch) pins Pi to one model with no floors, no switches and no failover | High (code and unit test 8); A and B ran this way | `index.ts` `/route`; `policy.ts` rule 1; `routing_enabled: false` in A's `plugin_loaded` event |

## Switch economics

| # | Claim | Confidence | Evidence |
|---|---|---|---|
| 8 | Every decision in the Best runs, switches included, was priced before the call, from prefix size, cache warmth and list prices. The one served model switch (pyinfra-1679, Gemini → Nemotron) was estimated at $0.00088 and cost $0.00046 at reference price | High (106 of 106 decisions carry an `estimate`; one served switch is a sample of one) | `estimate` and `estimate_check` in `traces/D/pyinfra-dev__pyinfra-1679_interface__yox4LSa.decisions.jsonl`, turn 14 |
| 9 | The estimate does **not** hold against reported usage on cache state: on the baselines, Gemini cached less than predicted (actual cost a median 1.5× the stay estimate; 25 of 95 predicted-warm calls had no cached tokens) and Nemotron cached when the model said it would not (34 of 40 calls; actual a median 0.27× the estimate). On calls Gemini did cache, it served 93% of the predicted prefix. Best shows the same Gemini pattern: actual a median 1.41× the estimate; 20 of 89 predicted-warm calls had no cached tokens | High for A, B and Best (240 calls) | `traces/A/summary.json`, `traces/B/summary.json`, `traces/D/summary.json`; FAILURES.md F9 |
| 10 | Gemini's implicit cache served 68.5% of A's input tokens from cache | High for A's five trials; Google decides what to cache, so this is an observation, not a guarantee | RESULTS.md, `scripts/results.py` over A's traces |

## Results on the held-out tasks

| # | Claim | Confidence | Evidence |
|---|---|---|---|
| 11 | A passed 1 of 5 held-out tasks (copier-2646), at $0 actual and $0.3960 reference cost per passed task | High (counts); the pass rate itself is one sample per task | RESULTS.md; `runs/A-heldout-*` |
| 12 | Every A trial stopped at the 20-call cap, so A's failures are "not solved within 20 calls" | High | `call_cap` event with `good_calls: 20` in each A trace |
| 13 | B passed 0 of 5, including copier-2646, which A and Best passed | High (counts); one sample per task | RESULTS.md; `runs/B-heldout-*` |
| 14 | Best passed 1 of 5 (copier-2646, A's only pass) at $0 actual and $0.3318 reference cost per passed task, 16% less than A's $0.3960 | High (counts and arithmetic); one sample per task | RESULTS.md; `runs/D-heldout-*` |
| 15 | The 16% saving is **not** shown to come from routing. It comes from copier-2646 alone, where both configurations ran Gemini Flash-Lite and Best's trial had far more of its prompt served from Google's implicit cache (520K cached / 97K uncached input tokens against A's 206K / 383K). On the four tasks neither passed, Best cost 3% more than A. Best used the cheap tier for 6 of 100 calls. Five tasks with one run each cannot detect a difference smaller than one task | Medium (token counts are exact; the cause of the cache difference is Google's and is inferred) | RESULTS.md, "What the router did in Best" and "Where Best did worse than A" |
| 16 | By the decision rule committed before B and Best ran (MEMO.md), the result is "pilot": Best lost no task A passed and cost less per passed task | High (mechanical application of the rule) | MEMO.md; RESULTS.md |

## Things found that nobody asked about

| # | Claim | Confidence | Evidence |
|---|---|---|---|
| 17 | Pi 1.8.0 does not retry Gemini's free-tier 429s, per-minute ones included, because their text mentions "billing", which Pi treats as a lasting quota error. The task ends on the first one | High (seen four times) | FAILURES.md F1, F5; `runs/aborted/D-heldout-20261211-152752`, `runs/A-heldout-20261211-155323` (three trials, flagged by `scripts/results.py`) **v3.1 (this branch, not evaluated):** the plugin now makes Pi retry these when a retry can succeed; the claim about Pi itself is unchanged. |
| 18 | Gemini's free tier also limits input tokens per minute (250K), which an agent that resends a 40–60K-token conversation hits at about five calls a minute, well before the request limit | High | FAILURES.md F5; fixed by token pacing (`bb7248a`); no A re-run ended on a provider error |
| 19 | Harbor's `max_turns` counts failed attempts that Pi retries, so provider outages consume the model's turn budget | High | FAILURES.md F4; `runs/aborted/A-heldout-20261211-154738` (21 attempts, 8 failed) |
| 20 | The call cap holds at 20 successful calls, but the plugin's counter counts the aborted 21st turn (0 output tokens) as a good call, so traces and receipts report 21 | High | In every A and B trace: `call_cap` at 20, an `aborted` usage record with output 0, `call_cap` at 21; FAILURES.md F8 **v3.1 (this branch, not evaluated):** the counter no longer counts the aborted turn. |

## Weakest claims

- **Claims 14 and 16** rest on one passed task per configuration. The rule says pilot, but one more or one fewer
  cache hit on copier-2646 would have flipped the cost comparison (claim 15). It is the result the VP cares most about
  and the one this data supports least.
- **Claim 9** depends on Gemini's implicit caching, which Google controls. The model assumes a 300-second lifetime that Google does not document for the free tier.
- **Claim 2** is shown by unit tests only: no held-out task led the agent to touch a sensitive path.
