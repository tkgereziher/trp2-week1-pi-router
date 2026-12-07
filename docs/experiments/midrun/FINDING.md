# Does a model change made during an agent run take effect at the next LLM call?

**Pi version:** `@earendil-works/pi-coding-agent` 1.8.0 (`out/pi-version.txt`).
**Date run:** 2026-12-07. **Answer: yes, at the very next request, including the request of the turn in which `turn_start` makes the change.**

## How it was tested

No provider keys were used. The container (`Dockerfile`, run with `--network none`) holds Pi 1.8.0 and a mock
OpenAI-compatible streaming server (`mock_server.mjs`) registered through `models.json` as provider `mock` with
two models, `mock-a` and `mock-b`. The server logs the `model` and `reasoning_effort` named by every request
(`out/requests.jsonl`). The server answers the first three requests with a `bash` tool call, so one `pi -p` run
makes four LLM calls in one agent run. An extension (`switcher.ts`) calls `pi.setModel(mock-b)` from a different
hook in each variant and logs `turn_start`, `model_select`, `before_provider_request` and `message_end`
(`out/switch-<variant>.jsonl`). Reproduce with `docker build -t midrun-pi:1.8.0 . && docker run --rm --network none -v $PWD/out:/out midrun-pi:1.8.0`.

## Results (`out/requests.jsonl`)

| Variant | Where `setModel` / `setThinkingLevel` was called | Request 1 | Request 2 | Requests 3-4 |
|---|---|---|---|---|
| `turn_start` | `turn_start` of turn 1 | mock-a | **mock-b** (same turn) | mock-b |
| `turn_end` | `turn_end` of turn 0 | mock-a | **mock-b** | mock-b |
| `tool` | `tool_execution_start` during turn 0 | mock-a | **mock-b** | mock-b |
| `effort` | `setThinkingLevel("high")` at `turn_start` of turn 1 | low | **high** (same turn) | high |

In every variant `message_end` reported the served model equal to the model named in the payload, and
`model_select` fired with `source: "set"` before the request.

## What this means for the router

- The router decides in `turn_start` and the decision governs that turn's own request: there is no
  one-call lag to account for in cost estimates or traces.
- Every real run re-checks this: each `usage` trace record carries `decided_model`, `served_model` and
  `served_matches_decision`. A `false` there would be a regression against this finding.

## Limits

- Tested on the `openai-completions` transport in `--print --mode json` (the mode Harbor uses). Pi's docs say
  some transports (OpenAI Codex WebSocket, Anthropic message threads) may send only the new part of the
  conversation; a model change on those is not covered by this test and is checked by `served_matches_decision`
  in real runs instead.
- The mock reports no cached tokens, so this test says nothing about cache behaviour across a switch.
