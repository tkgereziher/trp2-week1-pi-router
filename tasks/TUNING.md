# Tuning set (proposed 2026-12-07, not yet frozen)

**2026-12-11: `copier-org__copier-2646` removed.** It is one of the five held-out tasks (`HELDOUT.md`). No tuning run had used it.
The set is now 19 tasks (F subset: 9). Its row is struck through below.

All tuning happens on these 20 tasks and nothing else. The list is fixed by `scripts/select_tuning.py` (seed `20261207`)
and must be committed before the first tuning run.

**Dataset:** `swe-rebench/swe-rebench-leaderboard@sha256:c90d7716b4ab56bd545dd31af46a808ff3ce44c0537fba041524c5dad353a159`
(860 Python tasks). The other registry version, `sha256:ebe7444e…`, has byte-identical task contents (checked with `diff -rq`).

**Machine-readable lists:** `tuning.txt` (all 20), `tuning-f-subset.txt` (first 10, for configuration F), and `tuning.json` (with the metadata below).

## How the tasks were chosen

| Rule | Why |
|---|---|
| Issue created 2026-01-01 to 2026-05-14 | Older than the held-out window (from 2026-05-15). The newest leaderboard task is dated 2026-05-12, so there is no overlap. Recent windows are the closest in time to the held-out tasks |
| No `_interface` variants; reference patch ≤ 300 changed lines | Keeps one task format and skips outliers |
| Stratified by reference-patch size: 7 small (≤ 14 lines), 7 medium (15–42), 6 large (43–300) | Routing only matters if the set contains both easy and hard work. The cut points are the pool's 25th and 75th percentiles |
| At most one task per repository | Stops one project's habits from dominating the tuning |
| Strata interleaved | Any prefix, including the 10-task F subset, stays mixed |

Candidate pool after the window and format filters: 166 tasks from 118 repositories.
Every task in the dataset is labelled `difficulty = "medium"`, so the label carries no information and is not used.

## The 20 tasks

| # | F | Size | Created | Patch | Files | F2P | Task |
|---|---|---|---|---|---|---|---|
| 1 | F | small | 2026-02-01 | 13 | 2 | 1 | scikit-learn__scikit-learn-33168 |
| 2 | F | medium | 2026-03-22 | 17 | 1 | 1 | pgmpy__pgmpy-3137 |
| ~~3~~ | ~~F~~ | ~~large~~ | ~~2026-04-30~~ | ~~61~~ | ~~2~~ | ~~1~~ | ~~copier-org__copier-2646~~ (held out) |
| 4 | F | small | 2026-02-09 | 10 | 1 | 2 | keras-team__keras-22138 |
| 5 | F | medium | 2026-02-09 | 29 | 2 | 1 | pandas-dev__pandas-64092 |
| 6 | F | large | 2026-02-22 | 171 | 8 | 28 | jmcgeheeiv__pyfakefs-1286 |
| 7 | F | small | 2026-02-17 | 12 | 1 | 2 | tox-dev__sphinx-autodoc-typehints-607 |
| 8 | F | medium | 2026-01-05 | 19 | 1 | 1 | allenneuraldynamics__aind-data-schema-1677 |
| 9 | F | large | 2026-01-08 | 54 | 2 | 4 | tox-dev__tox-3666 |
| 10 | F | small | 2026-03-15 | 12 | 2 | 1 | sqlfluff__sqlfluff-7615 |
| 11 | | medium | 2026-04-30 | 23 | 1 | 6 | hkuds__openharness-217 |
| 12 | | large | 2026-02-11 | 122 | 5 | 3 | pyjanitor-devs__pyjanitor-1593 |
| 13 | | small | 2026-04-16 | 12 | 1 | 2 | ultraplot__ultraplot-696 |
| 14 | | medium | 2026-04-09 | 28 | 2 | 1 | tobymao__sqlglot-7479 |
| 15 | | large | 2026-04-10 | 47 | 1 | 3 | meltano__meltano-9950 |
| 16 | | small | 2026-02-18 | 10 | 2 | 5 | gammapy__gammapy-6409 |
| 17 | | medium | 2026-01-20 | 38 | 2 | 1 | python-markdown__markdown-1587 |
| 18 | | large | 2026-01-14 | 61 | 8 | 6 | scientific-python__docstub-123 |
| 19 | | small | 2026-02-19 | 14 | 1 | 4 | strands-agents__sdk-python-1734 |
| 20 | | medium | 2026-01-12 | 19 | 1 | 1 | genericmappingtools__pygmt-4342 |

"Patch" is the number of changed lines in the reference fix; "F2P" is the number of tests that must go from failing to passing.
Patch size is only a stand-in for difficulty, fixed before any runs. Pass rates per configuration will show the real difficulty.

## Known mismatch with the held-out set

The held-out draw comes from the newest leaderboard window (2026-05-15 to 2026-07-01, 111 tasks). In the Harbor registry
that matches `ibragim-badertdinov/swe-rebench-07-2026`, whose description says **Go, Java, Python, Rust and TypeScript**.
This tuning set is **Python only**, because the leaderboard dataset with older windows is Python only. The engines' signals
(failed commands, failing test runs) are language-neutral, but `signals.ts`'s test-command pattern and anything learned on
these tasks may transfer less well to the other languages. This goes in KNOWN_GAPS.md. None of that dataset's tasks
were opened.

## Running

Every task asks for 8 GB of memory and Docker here has 8.3 GB, so runs go one at a time (`-n 1`).
```bash
harbor run -d swe-rebench/swe-rebench-leaderboard@sha256:c90d7716b4ab56bd545dd31af46a808ff3ce44c0537fba041524c5dad353a159 \
  $(sed 's/^/-i /' tasks/tuning.txt) -n 1 ...
```
