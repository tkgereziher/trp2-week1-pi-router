# ADMISSION

World: `software/tkgereziher-copperline-routing` v1.2.0 (authored as `software/copperline-routing`).
Package: `interim/copperline-package.zip` (world.yaml + three scenarios).

| Incident | Stored id | Cause | Compiled | Admission result | Date passed |
|---|---|---|---|---|---|
| Pi keeps saying "sub-task failed" | `tkgereziher-thinking-blocks-dropped` | Pi with the provider's rules (thinking blocks dropped on a model switch) | 2026-12-09 | Admitted | 2026-12-09 |
| Pi is "rate limited" all afternoon | `tkgereziher-budget-per-process` | Plugin (request budget enforced per process, not per key) | 2026-12-09 | Admitted | 2026-12-09 |
| Pi's reviews got shallow, and the bill went down | `tkgereziher-spec-field-renamed` | Plugin (sub-task spec field renamed; dispatcher reads the default tier) | 2026-12-09 | Admitted | 2026-12-09 |

For each, record the six checks from the admission report: schema + lints, oracle 5x, no-op no
drift, baselines fail, browser = headless, no leak.

## History

- v1.0.0 world with three incidents planted on composed components (`review-floor-gone`,
  `cache-prefix-broken`, `phantom-cache-spend`). They compiled, but admission failed with
  `no_symptom_checks` (the grader has no fix checks for composed-component state) and
  `sealed_string_in_tool_result`. Those drafts are kept in `interim/drafts-not-admissible/`.
- v1.2.0 adds the request path as simulated units (sub-task queue → Pi dispatcher → Anthropic
  endpoint, plus the plugin's spec writer). All three incidents are now planted on the dispatcher
  with catalogued failure mechanisms that have grader checks.
