# Known gaps

What this submission does not show, and why. Each gap says what it costs the reader's confidence.

## Evaluation

| Gap | Why | Effect on the results |
|---|---|---|
| **One sample per task per configuration.** The original brief asked for 3 on A and Best | OpenRouter's free tier allows 50 requests a day (key reports `is_free_tier: true`). The user chose not to buy credits, to keep spend at $0 | Five tasks, one run each: a single lucky or unlucky trial moves a configuration's pass rate by 20 points. RESULTS.md reports counts, not rates with error bars |
| **Every configuration is capped at 20 successful model calls per task** (`MAX_TURNS=20`, enforced by the plugin; provider errors do not count) | B's quota: 5 tasks × 20 calls must fit in about 100 requests over two days | Tasks that need more than 20 calls fail for all three configurations. The cap is the same for A, B and Best, so the comparison is fair, but absolute pass rates are lower than uncapped Pi would get |
| **B ran on 2 of the 5 tasks** (hermes-webui-330, pyinfra-1679) | The model pair changed twice on 2026-12-11 (free-tier daily limits, see `runs/aborted/README.md`). B's first two tasks had run on the earlier cheap model, and by then that day's OpenRouter quota was spent. The 50 requests of 2026-12-12 cover two tasks at the 20-call cap | B's three other tasks are reported as "not run (quota)", never as failures. The A-vs-B comparison rests on two tasks |
| **Best and B share one OpenRouter quota on 2026-12-12** | Both run after the 00:00 UTC reset | If B uses the day's requests first, Best's cheap-tier calls get 429s and fail over to Gemini; any such failover is in the traces and FAILURES.md |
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
| Failover switches provider, never key: one key per provider | The tutors' guide also rotates keys. Extra keys do not add quota on either provider (Gemini counts per project, OpenRouter per account), so rotation would only spread the load |
| The cache-lifetime and effort-change cache rules for Google and OpenRouter are assumptions (`effort_change_cache`) | Checked against reported cached tokens in traces where available (DESIGN.md); not confirmed by the providers |
