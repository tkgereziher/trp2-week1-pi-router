# Aborted held-out runs (2026-12-11, 12:09–12:40 UTC)

A and D were started side by side. Both use Gemini 3.6 Flash on one Google AI Studio free-tier project,
which allows 5 requests per minute per model. Together they exceeded it. Gemini's 429 text says "check
your plan and billing details"; Pi 1.8.0 classes any error mentioning "billing" as a lasting quota error
and ends the task without retrying (`pi-ai/dist/utils/retry.js`, NON_RETRYABLE_PROVIDER_LIMIT_ERROR_PATTERN).

- `D-heldout-20261211-152752/copier-org__copier-2646__3LByzuA`: 10 good calls, 4 provider errors
  (one 5-minute header timeout, two 503s, one 429). The router failed over to Nemotron on the 429,
  but Pi had already ended the run. Reward 0. Counted as an infrastructure failure, not a result.
- `A-heldout-20261211-150920`: stopped by hand during its first task after the same errors.

Fix (commit after this file): request pacing in the plugin, at most 4 requests per minute to Gemini and
16 to Nemotron, in every configuration; and A and D run one at a time. See FAILURES.md.

## Model pair changed twice on 2026-12-11; these runs used earlier pairs

- `B-heldout-day1-20261211-150919` (policy v2.0.0, B = Nemotron 3.5 Super VL `:free`): 0/2 on
  pyinfra-1679 and hermes-webui-330, 21 calls each, $0 actual. Valid runs, but of a model that is no
  longer B, so not in RESULTS.md.
- `A-heldout-t1-20261211-153943` (A = Gemini 3.6 Flash): ended on its first call. Gemini 3.6 Flash's
  free tier allows **20 requests a day** per project (429 `GenerateRequestsPerDayPerProjectPerModel-FreeTier`,
  value 20); the probes and the aborted A/D runs had used them up.

Policy v3.0.0 moved A to Gemini 3.5 Flash-Lite (free tier reported at 15/min, 500/day) and B to Nemotron
3.5 Lightning `:free` (12x cheaper on input, 25x on output). All results in RESULTS.md use v3.0.0.

## A, policy v3.0.0, first attempt (12:43 UTC)

`A-heldout-20261211-154*`: copier-2646 ended after 9 good calls: five 503 "high demand" errors from
Gemini 3.5 Flash-Lite in a row, and Pi 1.8.0's default retry budget (3 tries, 2/4/8 s) ran out. Stopped
by hand. Fix: the adapter sets the same larger retry budget for every configuration (8 retries, from 4 s,
capped at 60 s), merged into Pi's settings.json (`harbor_agent/routed_pi.py`).

## A, policy v3.0.0, second attempt (12:47 UTC)

`A-heldout-20261211-1547*`: copier-2646 stopped at 21 attempts: 13 good calls and 8 failed with 503s.
Harbor's `max_turns` extension counts every turn, including failed attempts, so provider outages used
up the task's budget. Fix: the cap moved into the router plugin (`PI_ROUTER_MAX_CALLS`), counting only
calls that returned a model response, in every configuration.
