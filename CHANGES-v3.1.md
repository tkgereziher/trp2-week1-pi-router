# v3.1: fixes from the v3.0.0 held-out runs (branch `v3.1-fixes`)

**Not evaluated on any task.** RESULTS.md, CLAIMS.md and MEMO.md describe v3.0.0, the code on `master` that produced
them. Re-running v3.1 on the held-out tasks to pick its settings would tune the router on the evaluation set, so its
new numbers are design choices, marked "not fitted" in `policy/router-policy.yaml`. The next step is a tuning-set run
(`tasks/TUNING.md`), then `scripts/fit_logreg.py`, then a fresh held-out comparison.

Plugin `pi-copperline-router@0.2.0`, policy v3.1.0. A v3.0.0-style policy (without the new sections) still loads and
behaves as before.

| What the v3.0.0 runs showed | v3.1 change | Tested by |
|---|---|---|
| Routing barely routed: every held-out task stepped up at turn 5-6 on "5 turns without progress" while the agent was still reading the code (RESULTS.md, "What the router did") | Until the first edit, for at most 8 turns, reading a file or running a new command successfully counts as progress (`signals.exploration_turns`) | Unit test "v3.1 signals" |
| Four tasks spent ~15 calls at the top tier and still failed the same tests as A | At the top tier, 8 turns without progress → one tier down; "no progress" alone cannot climb back for 10 turns, failures still can, floors hold (`top_not_helping`) | Unit test "v3.1 policy" |
| ytmusicapi-909's prompt grew to ~70K tokens: 67% more cost than A, 45 s pacing waits | Routing on: ask Pi to compact past 64K tokens, at most every 10 turns (`compaction`) | Not tested (needs a long real session) |
| F9: Nemotron's cache treated as always cold, yet cached on 34 of 40 calls; Gemini "warm" calls often uncached | OpenRouter cache lifetime 300 s; minimum cacheable prompt per provider; each model's real cached share learned in the session from reported cached tokens (`cache_hit_learning`), shown per call as `cache_learning` | Unit tests "v3.1 cost model", "v3.1 cache learning"; e2e (`docs/experiments/v31/`) |
| F8: the aborted turn at the cap counted as a good call; F8/pyinfra turn 20: a switch decided after the cap, never served | Aborted turns are not calls (receipt `aborted_calls`); no decision after the cap (`turn_after_cap_skipped`) | e2e `cap-routing-on` |
| F10: decision `turn` restarted at 0 after a Pi retry | `turn` is the router's own count; Pi's is kept as `pi_turn_index` | e2e `limits-routing-off` |
| F6 (and F1, F5): Pi never retries Gemini's per-minute 429 because its text says "billing"; failover came too late to matter | Errors are handled before Pi's retry check: daily limit → rotate key, else fail over at once; when a retry can succeed, the error text is rewritten so Pi retries (`retry_provider_limits_pi_refuses`). Applies with routing on and off | Unit test "v3.1 errors"; e2e `limits-routing-off` vs `limits-v300-behaviour` |
| KNOWN_GAPS: failover switches provider, never key; keys swapped by hand between jobs | Key rotation inside a run: the next key (`GEMINI_API_KEY_2`, `OPENROUTER_API_KEY_2`) is copied into the variable Pi reads; the adapter passes the `_2` keys into trials when set | e2e `limits-routing-off` (request 3 carried the second key) |
| KNOWN_GAPS: pacing is per process | Pacing shared by all Pi processes on one machine through a ledger file (`shared_pacing`, `PI_ROUTER_PACE_FILE`) | Unit test "v3.1 shared pacing" (ledger parser only) |
| Engine 2's weights never fitted; `scripts/fit_logreg.py` was referenced but missing | `scripts/fit_logreg.py`: fits from tuning runs (label: B failed the task), refuses held-out tasks | `--selftest`; refused the held-out runs |

To use key rotation, put the second keys in the env file as `GEMINI_API_KEY_2=` and `OPENROUTER_API_KEY_2=` (not as
commented-out lines). Tests: `npm --prefix plugin test` (23 tests). Policy rules with code references: POLICY.md.
