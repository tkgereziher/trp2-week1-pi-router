# Known gaps

What this submission does not show, and why. Each gap says what it costs the reader's confidence.

## Evaluation

| Gap | Why | Effect on the results |
|---|---|---|
| **One sample per task per configuration.** The original brief asked for 3 on A and Best | OpenRouter's free tier allows 50 requests a day (key reports `is_free_tier: true`). The user chose not to buy credits, to keep spend at $0 | Five tasks, one run each: a single lucky or unlucky trial moves a configuration's pass rate by 20 points. RESULTS.md reports counts, not rates with error bars |
| **Every configuration is capped at 20 successful model calls per task** (`MAX_TURNS=20`, enforced by the plugin; provider errors do not count) | B's quota: 5 tasks × 20 calls must fit in about 100 requests over two days | Tasks that need more than 20 calls fail for all three configurations. The cap is the same for A, B and Best, so the comparison is fair, but absolute pass rates are lower than uncapped Pi would get |
| **B's held-out runs are split over two quota days** (hermes-webui-330 and pyinfra-1679 on 2026-12-11 from 17:00 UTC; the other three after the 2026-12-12 00:00 UTC reset) | The model pair changed twice on 2026-12-11 (free-tier daily limits, see `runs/aborted/README.md`); B's first two tasks had run on the earlier cheap model and were re-run | Same model, policy and plugin commit on both days. All five B tasks ran; none is "not run" |
| **Two API keys per provider, swapped between Harbor jobs, never within one** (`.env` holds one active key per provider; the adapter reads only `GEMINI_API_KEY` and `OPENROUTER_API_KEY`) | One free-tier OpenRouter key (50 requests a day) cannot cover B on five tasks plus Best's cheap-tier calls before the deadline | Models, prices and the plugin are identical on both keys. What can differ is rate-limit behaviour (each key has its own daily and per-minute counters), so a 429 or failover in one job says nothing about the other key. For the 2026-12-12 jobs (B's last three tasks, all of Best), `runs/overnight-20261212.log` records which key file each job used ("key1"/"key2", never the key) and the free requests left before it; for earlier jobs it is not recorded. No 429 occurred in any of them |
| **Best and B share OpenRouter quota on 2026-12-12** | Both run after the 00:00 UTC reset | Did not bite: each job ran on the key with more requests left, no key went below 10, and Best had no 429 and no failover (`runs/overnight-20261212.log`, `traces/D/summary.json`) |
| **A's first job ran before token pacing** (`runs/A-heldout-20261211-155323/`, scored for pyinfra-1679 and fusesoc-776, started 12:53 UTC; token pacing landed in `bb7248a` at 13:16 UTC) | Token pacing was the fix for three A trials that this job lost to Gemini's per-minute token limit (FAILURES.md F5) | Pacing only adds waits before calls; it changes no routing and no prompt. Waits can change what Google keeps in its cache and the wall-clock. The other three A trials, all of B and all of Best ran with it |
| **Cost differences between configurations depend on Google's implicit cache**, which varies from run to run | Gemini decides what to cache; we cannot pin it | Best's 16% lower cost per passed task comes from one task where Best's trial got far more cache hits than A's on the same model (RESULTS.md). With one run per task, this variation is not averaged out |
| **Pacing is per process** | Each Pi process tracks only its own requests | Two runs in parallel on one provider can together exceed a per-minute limit. A and Best never share Gemini at the same time; B and Best share OpenRouter on Saturday, but Best's cheap-tier calls are sparse |
| **No tuning runs**; Best was chosen without tuning evidence | The free quota was spent on held-out runs first. The tuning set (`tasks/TUNING.md`) is unused | Best = D (rules engine) is a design choice, not a measured win over E. See DESIGN.md |
| **Engine 2's weights were never fitted** (`prior-0`, hand-set) | Fitting needs B's failures on tuning tasks (label = B failed), which the quota could not cover | E is a working engine with untrained weights. It is not offered as Best |
| **Tuning-set format differs from held-out**: tuning excluded `_interface` tasks on purpose; 4 of the 5 held-out tasks are `_interface` variants | The held-out list arrived after the tuning set was fixed | Moot in practice, since no tuning runs happened. Recorded because the policy's thresholds were set without seeing this task format |
| **One held-out task was in the tuning set** (`copier-org__copier-2646`) | Both came from the same dataset window | Removed from tuning before any tuning run, so no tuning result could have seen it (`HELDOUT.md`) |
| **Configuration C (Pi with pi-jev-router) skipped** | Needs a Vercel AI Gateway key, which this project does not have | No comparison with Jev's router |
| **All tasks are Python** | The leaderboard dataset is Python-only | Nothing is shown about other languages |

## Cost

| Gap | Why | Effect |
|---|---|---|
| **Reference cost for the `:free` model uses the paid route's list price** (`nvidia/nemotron-3.5-lightning`, $0.025 / $0.10) | The `:free` route is listed at $0 | Reference cost for B and the economy tier is an estimate at another route's price, labelled as such in every trace record (`price_source`) |
| **Gemini prices come from Pi 1.8.0's catalog**, checked 2026-12-11 against what the API serves (`modelVersion: gemini-3.5-flash-lite`) | No billing on a free-tier project, so there is no invoice to check against | Reference cost is only as good as the catalog |
| **Gemini caching is implicit**: Google decides what to cache; the switch-cost model assumes a 300 s lifetime (`cache_ttl_seconds_override`) | No explicit cache control on the free tier | The cache hit rate in RESULTS.md is what Google reported. Where it caches less than assumed, the router overestimated the cost of leaving Gemini, so it stepped down less often than it could have |
| **Monday's smoke runs predate the $0 rule**: one paid Sonnet 5.5 run, $0.0207 (`runs/monday-pi-sonnet`) | The $0 rule arrived on 2026-12-11 | The only money spent in this project. It is not part of any held-out result |
| **A's held-out trials straddle one plugin rebuild** (commit `dcc0a49`) | A fix to how sub-task cost is recorded landed while A was running | Accounting only: no routing rule changed, and A runs with routing off |

## Router

| Gap | Effect |
|---|---|
| Failover depends on Pi's error text: `errorKind` matches "429", "rate limit", "quota", "503", "overloaded", "unavailable", "high demand", "413", "too large" | A provider wording outside that list counts as "other" and does not trigger failover |
| Failover fires after Pi has decided whether to retry. On an error Pi will not retry (any message mentioning "billing", such as Gemini's free-tier 429s), the run has already ended when the router switches (FAILURES.md F6) | Pacing prevents the per-minute 429s, so this did not end any held-out trial after the fix; a daily-quota 429 would still end the task |
| Failover switches provider, never key. The second key per provider is swapped in by hand between jobs (see Evaluation) | The tutors' guide also rotates keys inside a run. A key running out mid-task is handled only by provider failover, not by moving to the other key |
| The call cap's counter counts an aborted call as a good one. At 20 good calls the plugin aborts; Pi has already started one more turn, which ends `aborted` with 0 output tokens, and the counter logs a second `call_cap` at 21 (`index.ts:381`, FAILURES.md F8) | The cap holds: no capped trial got model work past 20 calls. But call counts in traces, receipts and `scripts/results.py` read 21, one high. Left unfixed on purpose: A ran with this code, and B and Best must run the same |
| **The switch-cost model treats Nemotron's cache as always cold**, but OpenRouter served cached tokens on 34 of B's 40 answered calls; for Gemini it predicts warm on small prompts Google did not cache (FAILURES.md F9) | Estimates for staying on Nemotron run about 4× high (median actual ÷ predicted 0.27) and for Gemini 1.5× low. Left as is for Best's held-out runs, so the policy is not tuned on held-out evidence. Best's own estimate-vs-reported figures are in `traces/D/summary.json` |
| The cache-lifetime and effort-change cache rules for Google and OpenRouter are assumptions (`effort_change_cache`) | Checked against reported cached tokens in traces where available (DESIGN.md); not confirmed by the providers |
| Decision records take `turn` from Pi, which restarts it at 0 after Pi retries a failed call (FAILURES.md F10) | Cosmetic: the policy counts turns itself. Order decisions by `decision_id`, not `turn`, across a retry |
