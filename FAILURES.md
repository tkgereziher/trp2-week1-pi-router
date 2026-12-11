# Failures

Every failure seen this week in the plugin, its harness and the free-tier setup. Each one lists the evidence and whether it matches one of the three incidents predicted in [PREDICTIONS.md](PREDICTIONS.md), which is frozen: committed before Wednesday 20:00 UTC and not edited since. "Caused by my plugin" follows the predictions' own definition.

## Scored against the predictions

| Incident (P predicted) | Happened? | Evidence |
|---|---|---|
| spec-field-renamed (0.30) | **No** | Validation for missing and misspelled `step_up` / `step_down` / `no_switch` keys landed on 2026-12-11 (`57c1f00`, unit test 12), before any held-out run. The policy changed three times after that (v1.2.0, v2.0.0, v3.0.0). Each version loaded without error. The aborted D trial's trace shows the rules firing with the file's values (`step_up:signal`, `stay:low_confidence`: `runs/aborted/D-heldout-20261211-152752`); Best's held-out traces are checked the same way. |
| thinking-blocks-dropped (0.20) | **No** | The prediction assumed an Anthropic model in the pool. Under the $0 rule (2026-12-11) the pool became Gemini plus Nemotron, both called without Anthropic's thinking-block rule. Whether Best switched providers on held-out tasks, and whether any request was rejected afterwards, is checked from its traces (`served_matches_decision`, provider errors after a switch); see "Best (D)" below. The specific risk the prediction named cannot occur without an Anthropic model. |
| budget-per-process (0.05) | **Yes, in the harness; the plugin's own pacer has the same weakness** | See F1 below. Two Pi processes on one Google project together broke Gemini's 5-requests-per-minute free limit. The plugin had no request budget then. The pacer added in response (`32490b7`) is itself per process, so it cannot coordinate two parallel runs; the runs were serialised instead. |

## Failures in order

| # | When (UTC) | What happened | Cause | Fix | Evidence |
|---|---|---|---|---|---|
| F1 | 12-11 12:09–12:40 | A and D, run side by side on Gemini 3.6 Flash, both stopped early. D's copier trial made 10 good calls, then a 5-minute header timeout, two 503s and a 429. The router failed over to Nemotron on the 429, but Pi had already ended the run | Gemini's free tier allows 5 requests a minute per **project**, shared by both processes. Its 429 text mentions "billing", which Pi 1.8.0 treats as a lasting quota error, so it does not retry and the task ends. Failover after the run has ended cannot help | Request pacing in the plugin, in every configuration (`rate_limits_per_minute`); one Gemini-heavy run at a time | `runs/aborted/D-heldout-20261211-152752`, `runs/aborted/README.md` |
| F2 | 12-11 12:40 | A's first task ended on its first call | Gemini 3.6 Flash's free tier allows **20 requests a day** per project. The probes and F1 had used them up | Policy v3.0.0: A moved to Gemini 3.5 Flash-Lite, which has a much larger free tier. B moved to Nemotron 3.5 Lightning to keep a 3× price gap | `runs/aborted/A-heldout-t1-20261211-153943` |
| F3 | 12-11 12:44 | A's copier trial ended after 9 good calls | Five 503 "high demand" responses in a row. Pi's default of 3 retries (2 s, 4 s, 8 s) ran out | The same larger retry budget for every configuration: 8 retries from 4 s, capped at 60 s (`a42a11b`) | `runs/aborted/A-heldout-20261211-154308` |
| F4 | 12-11 12:48 | A's copier trial was cut at 21 attempts, 8 of them failed | Harbor's `max_turns` extension counts every turn, including failed attempts that Pi retries, so provider outages used up the model's budget | The cap moved into the plugin and counts only successful calls (`64dfcde`) | `runs/aborted/A-heldout-20261211-154738` |
| F5 | 12-11 13:00–13:15 | Three of A's five trials ended on a 429 | Gemini's free tier also caps **input tokens at 250,000 per minute**. Pi resends the whole conversation (40–60K tokens) on every call. This 429 also mentions billing, so Pi does not retry it | The pacer also counts input tokens per minute (`input_tokens_per_minute`, `bb7248a`). The three tasks were re-run; none of the re-runs ended on a provider error | `runs/A-heldout-20261211-155323` (flagged by `scripts/results.py`), re-runs in `runs/A-heldout-rerun-20261211-161745` |
| F6 | 12-11 | The failover rule (2 errors in a row, or a 413) fires in `message_end`, after Pi has already decided whether to retry. On an error Pi will not retry, the switch comes too late | Design gap: the plugin cannot change Pi's retry classification | Not fixed. The pacer keeps the per-minute 429s from happening. Recorded in KNOWN_GAPS | F1 trace: `failover` event at the last line before `receipt` |

## Baselines and Best on the held-out tasks

Every held-out failure below is a task the model did not solve within 20 successful calls: the verifier ran the task's tests and some failed. These are model results, not plugin failures, and they are in RESULTS.md.

- **A (Gemini 3.5 Flash-Lite, pinned):** failed hermes-webui-330, pyinfra-1679, fusesoc-776 and ytmusicapi-909; passed copier-2646.
- **B (Nemotron 3.5 Lightning, pinned)** and **Best (D):** filled in from the 2026-12-12 runs.
