# Do the v3.1 error-handling and call-cap fixes work inside a real Pi?

**Pi version:** `@earendil-works/pi-coding-agent` 1.8.0 (`out/pi-version.txt`). **Plugin:** `pi-copperline-router@0.2.0`,
policy v3.1.0 (branch `v3.1-fixes`). **Date run:** 2026-12-12. **Answer: yes, for the three cases tested.**

## How it was tested

No provider and no real key was used. The container (`Dockerfile`, run with `--network none`) holds Pi 1.8.0, the built
plugin (`router.js`, a copy of `plugin/dist/router.js`) and a mock OpenAI-compatible server (`mock_server.mjs`) registered
in `models.json` as provider `mock`, with the key read from `$MOCK_KEY` at request time. The server answers by request
number and logs, for every request, which fake key it carried and which model it named (`out/requests.jsonl`).
The policy is a copy of `policy/router-policy.yaml` v3.1.0 pointed at the mock models, with pacing limits and price
overrides removed and `key_rotation: {mock: [MOCK_KEY, MOCK_KEY_2]}` (`policy-mock.yaml`); every rule is unchanged.
`policy-mock-v300.yaml` is the same with the retry rewrite and key rotation switched off, which is how v3.0.0 behaved.
The error texts are the Gemini free-tier 429s from the held-out A runs: "You exceeded your current quota, please check
your plan and billing details" with `quotaId` `GenerateRequestsPerDayPerProjectPerModel-FreeTier` (daily) or
`GenerateRequestsPerMinutePerProjectPerModel-FreeTier` (per minute).
Reproduce: `docker build -t v31-pi:1.8.0 . && docker run --rm --network none -v $PWD/out:/out v31-pi:1.8.0`.

## Results

| Variant | Requests the mock saw (`out/requests.jsonl`) | Pi exit | Router trace (`out/<variant>/router-trace.jsonl`) |
|---|---|---|---|
| `limits-routing-off`: v3.1, routing off (like configs A and B) | 1 tool call (key one) → 2 **daily 429** (key one) → 3 **per-minute 429** (**key two**) → 4, 5 tool calls → 6 "done" (key two) | 0 | `key_rotated` (to key 2 of 2, "daily limit on the current key") and `retry_enabled` after request 2; `retry_enabled` ("per-minute provider limit") after request 3. Receipt: 4 calls, 2 failed |
| `limits-v300-behaviour`: same errors, retry rewrite and rotation off | 1 tool call → 2 daily 429 → nothing more | 1 | Pi ended the task on the first 429, as in held-out A trials (FAILURES.md F5) |
| `cap-routing-on`: v3.1, routing on, `PI_ROUTER_MAX_CALLS=3`, every answer a tool call | 1, 2, 3 tool calls | 1 (aborted by the cap) | One `call_cap` event (`good_calls: 3`); the turn Pi started after it is `turn_after_cap_skipped` with no decision; its `aborted` usage record is not counted. Receipt: 3 calls, 1 aborted |

Also seen in the traces:

- The router's own `turn` counts up across Pi's retries (0 to 5), while Pi's `pi_turn_index` restarts at 0 after each
  retry, as in FAILURES.md F10.
- Cache learning: the mock reports 75% of the previous prompt as cached, and `cache_learning.hit_ratio_now` moves from 1
  to 0.925 to 0.8725 (weight 0.3 per call).

## What this means

- Pi's retry decision comes after the plugin's `message_end` handler, and the handler's replacement message is what Pi
  checks: rewriting the error text turns a task-ending 429 into a retried one.
- A key copied into the environment variable is used by Pi's next request: Pi resolves `$MOCK_KEY` (and the built-in
  `GEMINI_API_KEY`, `OPENROUTER_API_KEY`) on every request.

## Limits

- Mock provider on the `openai-completions` transport. Gemini's own transport and OpenRouter were not called.
- Failover between two real providers, the top-not-helping rule, exploration-as-progress and compaction are covered by
  unit tests only (`plugin/test/core.test.ts`), not by this run.
- Shared pacing across processes is unit-tested on the ledger parser only.
