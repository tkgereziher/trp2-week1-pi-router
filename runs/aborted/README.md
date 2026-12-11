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
