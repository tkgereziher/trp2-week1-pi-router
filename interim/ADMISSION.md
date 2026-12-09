# ADMISSION

World: `software/tkgereziher-copperline-routing` v1.3.0 (authored as `software/copperline-routing`).
Incidents at v1.1.0 (attempt 2: cited sources, observed runs, three milestones each).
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
  with catalogued failure mechanisms that have grader checks. All three admitted at 1.0.0;
  project attempt 1 graded 60/100 (realism 60, sealed half 60 on each).
- v1.3.0 world adds a "Real-world basis" section (vendor docs, public reports, observations from
  this repository's runs). Incidents 1.1.0 add a cited runbook page each, a decoy that must be
  ruled out on timing, and a third milestone. All three re-admitted on 2026-12-09.
