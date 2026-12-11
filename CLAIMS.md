# Claims

> **DRAFT.** Claims marked ⏳ wait on the Best (D) and B held-out runs; each is either confirmed from those files or
> withdrawn before submission. No claim reaches beyond the five held-out tasks.

Each claim has a confidence and the file that backs it. **High**: the evidence directly shows it, and I re-checked it.
**Medium**: the evidence shows it on a small sample, or rests on an assumption named in the claim. **Low**: suggested,
not shown. Unit test numbers refer to `plugin/test/` in file order (16 tests, all passing at the final commit).

## The plugin does what the brief requires

| # | Claim | Confidence | Evidence |
|---|---|---|---|
| 1 | The policy decides and the engines only advise. Two engines (rules, logistic regression) share one interface and swap with no policy change | High | `plugin/src/types.ts` (interface), `plugin/src/policy.ts` `decide`; unit test 9 |
| 2 | No engine answer and no task text can put Pi below a sensitive-path floor: floors are applied after the engine's advice | High (code and tests). On held-out runs: ⏳. In A and B no tool call targeted an `auth/`, `payments/` or `migrations/` path (they appear only in tool output). ytmusicapi-909's repository has `ytmusicapi/auth/` and `tests/auth/`, so Best may reach the `**/auth/**` floor there: confirm from its traces (`floor:` rule) | `policy.ts` floor step, applied last; unit tests 4 and 5 (injected "trivial typo" text) |
| 3 | Every policy rule in POLICY.md has code behind it, and a misspelled or missing switch key stops the plugin from loading | High | POLICY.md cites each rule's code; unit test 12 |
| 4 | A model or effort change made in `turn_start` takes effect on that same turn's request, not one call later | High on the mock provider; ⏳ confirm on real calls from Best's `served_matches_decision` | `docs/experiments/midrun/FINDING.md`; `usage.served_matches_decision` in Best traces |
| 5 | The plugin loads and records in Harbor runs, with routing off (A, B) and on (Best) | High | `plugin_loaded` event in every held-out trace, e.g. `runs/A-heldout-rerun-20261211-161745/copier-org__copier-2646__GFeYryp/agent/router/router-trace.jsonl` line 1 |
| 6 | The receipt reports model mix, actual spend, reference cost, cache hit rate and the cost of staying pinned to A's model, labelled as an estimate | High | `receipt.txt` in every trial's `agent/router/`; `index.ts` receipt code |
| 7 | One command turns routing off: `/route off` (or `PI_ROUTER_OFF=1` at launch) pins Pi to one model with no floors, no switches and no failover | High (code and unit test 8); A and B ran this way | `index.ts` `/route`; `policy.ts` rule 1; `routing_enabled: false` in A's `plugin_loaded` event |

## Switch economics

| # | Claim | Confidence | Evidence |
|---|---|---|---|
| 8 | Every switch in the Best runs was priced before it happened, from prefix size, cache warmth and list prices | ⏳ | `estimate` field of each Best decision record (`traces/`) |
| 9 | The estimate does **not** hold against reported usage on cache state: on the baselines, Gemini cached less than predicted (actual cost a median 1.5× the stay estimate; 25 of 95 predicted-warm calls had no cached tokens) and Nemotron cached when the model said it would not (34 of 40 calls; actual a median 0.27× the estimate). On calls Gemini did cache, it served 93% of the predicted prefix. Best's figures ⏳ | High for A and B (140 calls) | `traces/A/summary.json`, `traces/B/summary.json`; FAILURES.md F9 |
| 10 | Gemini's implicit cache served 68.5% of A's input tokens from cache | High for A's five trials; Google decides what to cache, so this is an observation, not a guarantee | RESULTS.md, `scripts/results.py` over A's traces |

## Results on the held-out tasks

| # | Claim | Confidence | Evidence |
|---|---|---|---|
| 11 | A passed 1 of 5 held-out tasks (copier-2646), at $0 actual and $0.3960 reference cost per passed task | High (counts); the pass rate itself is one sample per task | RESULTS.md; `runs/A-heldout-*` |
| 12 | Every A trial stopped at the 20-call cap, so A's failures are "not solved within 20 calls" | High | `call_cap` event with `good_calls: 20` in each A trace |
| 13 | B passed ⏳ of 5 | ⏳ | `runs/B-heldout-*` |
| 14 | Best passed ⏳ of 5 at ⏳ reference cost per passed task, ⏳ than A | ⏳ | RESULTS.md; `runs/D-heldout-*` |
| 15 | On these five tasks, routing did / did not pay for Copperline ⏳. Five tasks with one run each cannot detect a difference of less than one task; no claim is made about pass-rate differences smaller than that | ⏳ | RESULTS.md, "How to read these numbers" |

## Things found that nobody asked about

| # | Claim | Confidence | Evidence |
|---|---|---|---|
| 16 | Pi 1.8.0 does not retry Gemini's free-tier 429s, per-minute ones included, because their text mentions "billing", which Pi treats as a lasting quota error. The task ends on the first one | High (seen four times) | FAILURES.md F1, F5; `runs/aborted/D-heldout-20261211-152752`, `runs/A-heldout-20261211-155323` (three trials, flagged by `scripts/results.py`) |
| 17 | Gemini's free tier also limits input tokens per minute (250K), which an agent that resends a 40–60K-token conversation hits at about five calls a minute, well before the request limit | High | FAILURES.md F5; fixed by token pacing (`bb7248a`); no A re-run ended on a provider error |
| 18 | Harbor's `max_turns` counts failed attempts that Pi retries, so provider outages consume the model's turn budget | High | FAILURES.md F4; `runs/aborted/A-heldout-20261211-154738` (21 attempts, 8 failed) |
| 19 | The call cap holds at 20 successful calls, but the plugin's counter counts the aborted 21st turn (0 output tokens) as a good call, so traces and receipts report 21 | High | In every A and B trace: `call_cap` at 20, an `aborted` usage record with output 0, `call_cap` at 21; FAILURES.md F8 |

## Weakest claims

- **Claim 15** rests on five tasks with one run each. It is the claim the VP cares most about and the one this data supports least.
- **Claim 9** depends on Gemini's implicit caching, which Google controls. The model assumes a 300-second lifetime that Google does not document for the free tier.
- **Claim 2** is shown by unit tests. Whether any held-out run exercised a floor depends on Best's ytmusicapi-909 trial
  (the only held-out repository with an `auth/` directory the agent might touch); ⏳ from its trace.
