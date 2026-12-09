# SOURCES

Where each mechanism in the Copperline world and its incidents is documented, or where it was
observed. Aliases are the brief's; full references are at the end.

## Observed in my own runs (repository `trp2-week1-pi-router`, Pi 1.8.0, Harbor 0.28.0)

| Observation | Where | Used in |
|---|---|---|
| A model or effort change made at `turn_start` takes effect on that turn's own request; Anthropic's message format not covered | `docs/experiments/midrun/FINDING.md` (2026-12-07) | thinking-blocks-dropped (the switch is real and immediate; the Anthropic case is the untested gap) |
| Gemini 3.1 Flash-Lite answered every call with 503 "high demand"; Pi retried 3 times; no provider-error rule in the router; reward 0 at $0 | `runs/monday-pi-flashlite-2`, `-3` (receipt: "+4 failed with a provider error") | retries piling into dead work (thinking-blocks-dropped, budget-per-process) |
| Tier looked up by model name alone; with two tiers on Sonnet it would silently have run at the wrong effort; caught by a regression test | commit `f51c85d` | spec-field-renamed (a lookup that silently lands on the wrong tier) |
| Stay estimate priced new prompt tokens as plain input; Anthropic billed them as cache writes (1.25x) | `runs/monday-pi-sonnet` | world (cache prices) |

## World

| Behaviour in the world | Source | Documented or observed |
|---|---|---|
| A Pi extension hooks model selection before each request; the routing plugin picks the model there | *Pi extensions* | Documented |
| Opus / Sonnet / Haiku input prices $5 / $3 / $1 per MTok, output 5x input | Anthropic pricing page, read with *Prompt caching prices A* | Documented (check the page on the day you submit) |
| Cache read billed at 0.1x input; 5-minute cache write at 1.25x input; exact-prefix match | *Prompt caching prices A* | Documented |
| Cached input reported as `cache_read_input_tokens` (Anthropic) or `prompt_tokens_details.cached_tokens` (OpenAI) | *Prompt caching prices A*, *Prompt caching prices B* | Documented |
| Rate limits are counted per organisation/key per minute (requests and tokens); over the limit returns 429 with `retry-after` | Anthropic, *Rate limits* | Documented |
| With extended thinking and tool use, the thinking block of the last assistant turn must be passed back unmodified | Anthropic, *Extended thinking* | Documented |

## Incidents

### thinking-blocks-dropped (cause in Pi, under the provider's rules)

- **Mechanism:** a Pi release trims session history when the routing plugin switches model
  mid-session and drops the earlier thinking blocks. With extended thinking and tool use,
  Anthropic rejects a request whose last assistant turn lacks its thinking block (400
  `invalid_request_error`). Each stepped-up sub-task fails three times and goes dead.
- **Source:** Anthropic, *Extended thinking* (preserving thinking blocks during tool use);
  *Pi extensions* (where model switching and context handling live).
- **Simulated as:** a share of sub-tasks the dispatcher cannot send (poison messages) after the
  10:00 release; fixed by a rollback, then a re-drive of the dead sub-tasks.
- **Observed:** the switch itself (midrun FINDING: effective on the same turn); the Anthropic thinking-block case is untested, so it is a documented, publicly reported behaviour rather than one I saw.

### budget-per-process (cause inside the plugin)

- **Mechanism:** the plugin's request budget (110 a minute, under the 120-a-minute plan) is
  enforced inside each dispatcher process instead of across the shared team key. Normal traffic
  (~24 a minute) hides it; a backlog drains at up to 4 × 110 a minute, and the provider answers
  429. Retries make it worse, and scaling up adds more budgets.
- **Source:** Anthropic, *Rate limits* (limits are per organisation/key, not per client process);
  the plugin's own budget code.
- **Observed:** not in my plugin (it has no request budget). The retry pile-up is what I saw with the Flash-Lite 503s (`runs/monday-pi-flashlite-2`, `-3`).

### spec-field-renamed (cause inside the plugin)

- **Mechanism:** the plugin's spec writer moves the sub-task spec to schema v2 and renames the
  tier field. The dispatcher still decodes specs with its v1 reader, finds no tier under the old
  name and fills the default (the economy model). Review and plan work silently runs on Haiku;
  nothing errors and spend drops, so the cost dashboard looks like good news.
- **Source:** the plugin's spec format and loader (a missing key read with a default); *Pi
  extensions* for where the plugin hands its choice to Pi.
- **Observed:** the tier lookup by model alone (commit `f51c85d`), and `validatePolicy`
  (`plugin/src/policy.ts`) not checking the `step_up` / `no_switch` keys, so a renamed key is read as `undefined`.

## Where the world departs from the real systems

- One provider account stands in for the whole pool (three tiers on one key).
- The Pi dispatcher is a queue worker; in real Pi each terminal session calls the provider. The
  worker pool makes retries, dead sub-tasks and per-process budgets visible as queue state.
- The thinking-block rejection is simulated as a fixed share of failing sub-tasks, not by
  checking each request's message history.
- Cache writes are not billed separately in the simulation.

## References

- **Pi extensions**: Pi, *Extension API*. Model selection and the request hook a plugin can use (link as given in the brief).
- **Prompt caching prices A**: Anthropic, *Prompt caching*. https://docs.claude.com/en/docs/build-with-claude/prompt-caching
- **Prompt caching prices B**: OpenAI, *Prompt caching*. https://platform.openai.com/docs/guides/prompt-caching
- Anthropic, *Extended thinking* (thinking blocks with tool use). https://docs.claude.com/en/docs/build-with-claude/extended-thinking
- Anthropic, *Rate limits*. https://docs.claude.com/en/api/rate-limits
- **Brier 1950**: G. W. Brier, *Verification of forecasts expressed in terms of probability*, Monthly Weather Review 78(1):1–3, 1950.
