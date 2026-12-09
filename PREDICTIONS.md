# PREDICTIONS

Probability (0 to 1) that **my own routing plugin** (`plugin/`, policy v1.1.0) causes each incident
during this week's tuning and held-out runs. Committed before Wednesday 20:00 UTC and not edited
afterwards. Scored on Saturday against FAILURES.md with a Brier score (Brier 1950).

| Incident | P | Reason |
|---|---|---|
| spec-field-renamed (a policy or spec field read as a default, so work runs on the wrong tier) | 0.30 | `validatePolicy` (`plugin/src/policy.ts`) checks tier names but not the `step_up`, `step_down` or `no_switch` keys. A renamed or misspelled key compares as `undefined`, so that rule silently never fires and nothing errors. I will edit the policy during tuning and for REPLAY.md. The same family has already happened once: the pinned tier was looked up by model name alone and would have run config A at the wrong effort (fixed in `f51c85d`). |
| thinking-blocks-dropped (a mid-session model switch produces a request the provider rejects) | 0.20 | The plugin switches model mid-run with `pi.setModel` at `turn_start`, including Gemini Flash-Lite ↔ Sonnet 5.5 inside a tool loop, with thinking on. Anthropic requires the last assistant turn's thinking block when thinking is used with tools. After a switch from Gemini there is no Anthropic thinking block to send. My mid-run test (`docs/experiments/midrun/FINDING.md`) used a mock OpenAI-style server and explicitly does not cover Anthropic's message format. Not higher, because the plugin never edits history and Pi may convert cross-provider turns correctly. Not lower, because nothing I have run tests it. |
| budget-per-process (a request budget enforced per process lets parallel processes exceed the key's limit) | 0.05 | My plugin has no request budget at all. Its only limit is a per-task cost ceiling, and one task is one process, so per-process is correct there (sub-task spend is added back to the parent, `index.ts:413`). Any 429s in parallel Harbor runs would come from Harbor's concurrency on one key, not the plugin. |

The spread is deliberate. Policy loading is the code I change most, has the least validation and
has already failed once. The model switch is a real untested path. The budget failure has no code
in my plugin to fail.
