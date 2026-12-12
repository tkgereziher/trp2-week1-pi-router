# Failures

> **On branch `v3.1-fixes`:** this file describes v3.0.0, the code that produced every held-out result. Rows that v3.1 changes are marked "v3.1 (this branch, not evaluated)"; the full list is in [CHANGES-v3.1.md](CHANGES-v3.1.md).

Every failure seen this week in the plugin, its harness and the free-tier setup. Each one lists the evidence and whether it matches one of the three incidents predicted in [PREDICTIONS.md](PREDICTIONS.md), which is frozen: committed before Wednesday 20:00 UTC and not edited since. "Caused by my plugin" follows the predictions' own definition.

## Scored against the predictions

| Incident (P predicted) | Happened? | Evidence |
|---|---|---|
| spec-field-renamed (0.30) | **No** | Validation for missing and misspelled `step_up` / `step_down` / `no_switch` keys landed on 2026-12-11 (`57c1f00`, unit test 12), before any held-out run. The policy changed three times after that (v1.2.0, v2.0.0, v3.0.0). Each version loaded without error. The aborted D trial's trace shows the rules firing with the file's values (`step_up:signal`, `stay:low_confidence`: `runs/aborted/D-heldout-20261211-152752`); Best's held-out traces are checked the same way. |
| thinking-blocks-dropped (0.20) | **No** | The prediction assumed an Anthropic model in the pool. Under the $0 rule (2026-12-11) the pool became Gemini plus Nemotron, both called without Anthropic's thinking-block rule. On held-out tasks Best switched provider once inside a tool loop, Gemini → Nemotron on pyinfra-1679 at turn 14, with reasoning on: all 6 Nemotron calls after it were answered (`stop_reason` toolUse, no provider error), and every answered call in Best was served by the decided model (`served_matches_decision` 100 of 100, `traces/D/summary.json`). The specific risk the prediction named, Anthropic's thinking-block rule, was never tested, because no Anthropic model was in the pool. |
| budget-per-process (0.05) | **Yes, in the harness; the plugin's own pacer has the same weakness** | See F1 below. Two Pi processes on one Google project together broke Gemini's 5-requests-per-minute free limit. The plugin had no request budget then. The pacer added in response (`32490b7`) is itself per process, so it cannot coordinate two parallel runs; the runs were serialised instead. |

**Brier score (Brier 1950).** Outcome 1 if the incident happened in my runs, 0 if not:
((0.30 − 0)² + (0.20 − 0)² + (0.05 − 1)²) ÷ 3 = (0.090 + 0.040 + 0.9025) ÷ 3 = **0.344**. That is worse than the 0.25 that
answering 0.5 to every incident would score. Almost all of it comes from one miss: I put 0.05 on budget-per-process and
it happened, because I reasoned about the plugin's own per-task cost ceiling and did not count the harness running two
Pi processes on one Google key (F1). The two incidents I rated more likely did not happen, for reasons that came after
the predictions: validation for misspelled switch keys landed before any held-out run (`57c1f00`), and the $0 rule
removed the Anthropic model that thinking-blocks-dropped depended on. Counting budget-per-process as "happened" is
the strict reading: at the time the plugin had no request budget at all, so the incident came from the harness. Read
the other way, the score would be (0.090 + 0.040 + 0.0025) ÷ 3 = 0.044; I report 0.344.

## Failures in order

| # | When (UTC) | What happened | Cause | Fix | Evidence |
|---|---|---|---|---|---|
| F1 | 12-11 12:09–12:40 | A and D, run side by side on Gemini 3.6 Flash, both stopped early. D's copier trial made 10 good calls, then a 5-minute header timeout, two 503s and a 429. The router failed over to Nemotron on the 429, but Pi had already ended the run | Gemini's free tier allows 5 requests a minute per **project**, shared by both processes. Its 429 text mentions "billing", which Pi 1.8.0 treats as a lasting quota error, so it does not retry and the task ends. Failover after the run has ended cannot help | Request pacing in the plugin, in every configuration (`rate_limits_per_minute`); one Gemini-heavy run at a time | `runs/aborted/D-heldout-20261211-152752`, `runs/aborted/README.md` |
| F2 | 12-11 12:40 | A's first task ended on its first call | Gemini 3.6 Flash's free tier allows **20 requests a day** per project. The probes and F1 had used them up | Policy v3.0.0: A moved to Gemini 3.5 Flash-Lite, which has a much larger free tier. B moved to Nemotron 3.5 Lightning to keep a 3× price gap | `runs/aborted/A-heldout-t1-20261211-153943` |
| F3 | 12-11 12:44 | A's copier trial ended after 9 good calls | Five 503 "high demand" responses in a row. Pi's default of 3 retries (2 s, 4 s, 8 s) ran out | The same larger retry budget for every configuration: 8 retries from 4 s, capped at 60 s (`a42a11b`) | `runs/aborted/A-heldout-20261211-154308` |
| F4 | 12-11 12:48 | A's copier trial was cut at 21 attempts, 8 of them failed | Harbor's `max_turns` extension counts every turn, including failed attempts that Pi retries, so provider outages used up the model's budget | The cap moved into the plugin and counts only successful calls (`64dfcde`) | `runs/aborted/A-heldout-20261211-154738` |
| F5 | 12-11 13:00–13:15 | Three of A's five trials ended on a 429 | Gemini's free tier also caps **input tokens at 250,000 per minute**. Pi resends the whole conversation (40–60K tokens) on every call. This 429 also mentions billing, so Pi does not retry it | The pacer also counts input tokens per minute (`input_tokens_per_minute`, `bb7248a`). The three tasks were re-run; none of the re-runs ended on a provider error | `runs/A-heldout-20261211-155323` (flagged by `scripts/results.py`), re-runs in `runs/A-heldout-rerun-20261211-161745` |
| F6 | 12-11 | The failover rule (2 errors in a row, or a 413) fires in `message_end`, after Pi has already decided whether to retry. On an error Pi will not retry, the switch comes too late | Design gap: the plugin cannot change Pi's retry classification | Not fixed. The pacer keeps the per-minute 429s from happening. Recorded in KNOWN_GAPS | F1 trace: `failover` event at the last line before `receipt` **v3.1 (this branch, not evaluated):** fixed in `message_end`, before Pi's retry check (`docs/experiments/v31/FINDING.md`). |
| F7 | 12-11 18:06 | B's hermes-webui-330 trial: one call ended with `terminated: other side closed (UND_ERR_SOCKET)` | OpenRouter (or the network) closed the connection mid-response | None needed: Pi retried and the next call succeeded. The trial is valid (20 good calls, verifier ran) | `runs/B-heldout-20261211-204316/nesquena__hermes-webui-330_inter__kYyUDiV/agent/router/router-trace.jsonl` |
| F8 | every capped trial | The trace and `scripts/results.py` report 21 calls for a trial capped at 20. After the 20th good call the plugin logs `call_cap` and aborts; Pi has already started one more turn, which ends `aborted` with 0 output tokens. The plugin's counter counts that aborted record as a good call, so a second `call_cap` says `good_calls: 21` | **Plugin accounting bug**: `goodCalls()` counts every non-error record, including `aborted` (`plugin/src/index.ts`). No prediction covers it | Not fixed: A ran with this code, and B and Best must run the same. No extra model work is done (0 output tokens), so cost is unaffected; call counts read one high. Recorded in KNOWN_GAPS | Every A and B trace: `call_cap` at 20, an `aborted` usage record with output 0, `call_cap` at 21 **v3.1 (this branch, not evaluated):** fixed: aborted turns not counted, no decision after the cap (e2e `cap-routing-on`). |
| F9 | A and B held-out trials | The switch-cost model's cache assumption is wrong for both models in the pool. **Nemotron (OpenRouter):** predicted cold on all 40 answered B calls; OpenRouter reported cached tokens on 34 of them (0.98M cached tokens, none predicted), so the stay cost came out at a median 0.27× the estimate. **Gemini 3.5 Flash-Lite:** predicted warm on 95 of A's 100 answered calls; 25 had no cached tokens (median prompt 4.1K tokens vs 26K on hits), so actual cost ran a median 1.5× the estimate. Where Gemini did cache, it served 93% of the predicted prefix | **Plugin cost-model bug (policy):** `cache_ttl_seconds_override` sets a lifetime only for `google`; Nemotron falls back to Pi's catalog, which has none, so `isWarm` is always false for it (`plugin/src/index.ts` `prices`, `cost.ts` `isWarm`). For Gemini, the model ignores the provider's minimum prompt size and best-effort implicit caching. No prediction covers it | **Not fixed before Best ran**: the evidence comes from held-out runs, and changing the policy from it would tune on the held-out set. Effect on Best: on Nemotron the router overstates the cost of staying, so leaving the economy tier looks cheaper than it is; on Gemini it understates the cost of staying on small prompts. Fix for the next policy version: an `openrouter` lifetime and a minimum cacheable prefix per provider, then re-check against non-held-out runs | `traces/A/summary.json`, `traces/B/summary.json` (`estimate_vs_reported`); per-call `estimate_check` in `traces/A/`, `traces/B/` **v3.1 (this branch, not evaluated):** the fix listed here is in the branch policy (OpenRouter lifetime, minimum cacheable prompt, learned cached share); not re-checked on real runs. |
| F10 | 12-12 01:09 | Best's ytmusicapi-909 trial: one Gemini call failed with 503 "This model is currently experiencing high demand"; Pi retried it and the trial went on. After the retry the router's decision records restart their `turn` counter at 0 (turns 0–17, then 0–3) | The 503 is the provider's. The restart is Pi's: its retry starts a new agent loop, and the plugin takes `turn` from Pi's event | None needed for the trial: it is valid (20 good calls, verifier ran) and failover correctly did not fire on one error. The restarted counter is cosmetic in this trial (the policy's "turns since switch" uses its own count), but anyone reading `turn` across a retry should use `decision_id` order instead. No prediction covers it | `runs/D-heldout-20261212-040530/sigma67__ytmusicapi-909_interfac__gaaM6NH/agent/router/router-trace.jsonl` (decision `d0018`, `provider_error`) **v3.1 (this branch, not evaluated):** `turn` is the router's own count; Pi's is `pi_turn_index`. |
| F11 | 12-12 00:05–00:32 | The overnight job (`B` then `Best` after the OpenRouter reset) started 27 minutes late | My scheduling script waited with one long `sleep` until 00:05 UTC; the laptop suspended for part of the night despite a keep-awake request, and `sleep` does not count suspended time | I ended the stuck wait by hand at 00:32; every job then ran. Harness only: no trial affected. A wait loop that checks the clock every minute would not drift | `runs/overnight-20261212.log` (gap between "waiting 332 min" and the first quota check at 00:32:21) |

## Baselines and Best on the held-out tasks

Every held-out failure below is a task the model did not solve within 20 successful calls: the verifier ran the task's tests and some failed. These are model results, not plugin failures, and they are in RESULTS.md.

Every trial below reached the 20-call cap. Test counts are from each trial's `verifier/test-stdout.txt`.

| Task | A (Gemini 3.5 Flash-Lite, pinned) | B (Nemotron 3.5 Lightning, pinned) | Best (D) |
|---|---|---|---|
| hermes-webui-330 | ✗ 4 failed, 4 passed | ✗ 5 failed, 3 passed | ✗ 4 failed, 4 passed (A's four) |
| pyinfra-1679 | ✗ 3 failed, 10 passed | ✗ 3 failed, 10 passed | ✗ 3 failed, 10 passed (A's three) |
| copier-2646 | ✓ 7 passed | ✗ 1 failed, 6 passed (`test_cleanup_on_interrupt_during_git_clone`) | ✓ 7 passed |
| fusesoc-776 | ✗ 1 failed, 14 passed (`test_find_cores_records_parse_errors`) | ✗ same test | ✗ same test |
| ytmusicapi-909 | ✗ 1 collection error, no test ran (`PlaylistSortOrder` not importable) | ✗ same error | ✗ same error |

- **A:** `runs/A-heldout-20261211-155323/`, `runs/A-heldout-rerun-20261211-161745/`.
- **B:** `runs/B-heldout-20261211-204316/` (hermes-webui-330, pyinfra-1679; 2026-12-11 17:43–18:09 UTC) and
  `runs/B-heldout-20261212-033222/`, `-033658/`, `-034029/` (copier-2646, fusesoc-776, ytmusicapi-909; 2026-12-12
  00:32–00:44 UTC). Every call went to `nvidia/nemotron-3.5-lightning:free`, with no switch or failover (pinned). B
  failed all five, including copier-2646, the task A passed. No plugin failure beyond F8's call count; F7 was a
  provider socket error that Pi retried.
- **Best (D):** `runs/D-heldout-20261212-034407/` to `-040530/`, 2026-12-12 00:44–01:13 UTC. Best passed copier-2646
  and failed the other four on exactly the tests A failed. No failover. One provider error, a Gemini 503 that Pi
  retried (F10). No plugin failure beyond F8's call count and F10's restarted `turn` field. One cross-provider switch
  (Gemini → Nemotron on pyinfra-1679) with no request rejected afterwards (see the predictions above).
- All 2026-12-12 jobs ran at the same plugin, policy and adapter code as B's first two tasks; which OpenRouter key each
  job used is in `runs/overnight-20261212.log`.
