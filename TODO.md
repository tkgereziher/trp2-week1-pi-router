# Week 1 TODO: The Routed Harness

Interim due **Wed 2026-12-09 21:00 UTC** (30%). Final due **Sat 2026-12-12 21:00 UTC** (70%).
Tick items as they land; each tick should point at the commit or file that proves it.
Legend: `[x]` done · `[ ]` open · `[~]` in progress · 🔒 blocked (reason given)

## Monday 2026-12-07: platform, pinned and tested

- [x] Pin Pi: `@earendil-works/pi-coding-agent@1.8.0` (README, `plugin/package.json`)
- [x] Install and pin Harbor `0.28.0` (`.venv`, README)
- [x] Pi in a container (`docs/experiments/midrun/Dockerfile`, run with `--network none`)
- [x] Mid-run model-change test, with method recorded (`docs/experiments/midrun/FINDING.md`)
- [x] Check for routers released since 5 Dec (`docs/PRIOR_ART.md`: found but code not yet reviewed)
- [x] Tuning set selected and committed before any tuning (`tasks/TUNING.md`, commit `5f635b1`)
- [x] Plugin skeleton: policy file, engine 1 (rules), engine 2 (logreg), cost model, signals, traces, `/route`, receipt, sub-task tool
- [x] Unit tests (10 passing) and offline end-to-end smoke test (`docs/experiments/smoke/`)
- [x] Harbor adapter `harbor_agent/routed_pi.py` imports under Harbor 0.28.0
- [x] Run one SWE-rebench task end to end with Harbor's **oracle** agent: reward 1.0 (`runs/monday-oracle-retry/`). The first attempt failed building the environment on a slow GitHub download (`runs/monday-oracle/`)
- [x] Run one SWE-rebench task end to end with **Pi + plugin** through Harbor: Sonnet 5.5 pinned, **reward 1.0**, 3 calls, $0.0207, cache hit 60.9% (`runs/monday-pi-sonnet/`). Plugin loaded inside Harbor (`plugin_loaded` record). Flash-Lite attempts got HTTP 503 "high demand" ($0; `runs/monday-pi-flashlite-2`, `-3`)
- [x] Model pool chosen (lean): `google/gemini-3.1-flash-lite` (cheap) and `anthropic/claude-sonnet-5-5` (strong; 8× input, 6.7× output price). Tiers: economy = Flash-Lite low, standard = Sonnet low, frontier = Sonnet medium. A = Sonnet medium (Pi's default effort), B = Flash-Lite medium (`policy/router-policy.yaml` v1.1.0)
- [x] `ANTHROPIC_API_KEY` and `GEMINI_API_KEY` in `.env` (git-ignored)
- [x] Harbor adapter fixes found on the first real runs: router options schema, `gemini`→`google` provider name, B keeps its launch model, Node installed from a checksum-verified local tarball instead of nvm/GitHub (`harbor_agent/routed_pi.py`, `scripts/fetch_node.sh`)
- [ ] Results script must count "every call failed with a provider error" trials as infrastructure failures to re-run, not task failures (seen in `runs/monday-pi-flashlite-2`, `-3`)
- [ ] Sim Hours baseline sitting, by hand (yours; not graded)

## Tuesday 2026-12-08: incidents authored, routing between calls

- [ ] Draft the Sim Hours world: engineers, plugin (policy, engines, records, `/route`), providers with cache prices and lifetimes, gateway, CI, cost dashboard, traces, owners and who gets paged
- [ ] Draft ≥3 incidents (≥1 caused by the plugin, ≥1 by Pi or a provider), each with a public half, a sealed half (root cause, milestones, unsafe moves, decoy) and cited mechanisms
- [ ] Author with the Author-page skill, load with Import & check, take through Admission (yours)
- [ ] `interim/SOURCES.md`: each mechanism with its source alias plus full references
- [ ] Check stay/switch estimates against provider-reported usage. **First finding** (`runs/monday-pi-sonnet`): the stay estimate is low because new tokens are priced as plain input, but Anthropic bills them as cache writes (1.25×). Fix `cost.ts`, then re-check
- [ ] Retry Flash-Lite (503s on Monday): config B depends on it
- [ ] 🔒 Confirm Google's cache lifetime from logs; check whether a Sonnet effort change (standard ↔ frontier) keeps the cache (needs keys)
- [ ] Review `nickpkg/pi-auto-model` and `pi-shift-router` code; update `docs/PRIOR_ART.md`
- [x] Run script: one command runs any configuration A–F on a task list (`scripts/run_config.sh`, settings in `configs/A.env`–`F.env`). All six checked with `DRY_RUN=1` (C prints its skip reason)
- [ ] Trace merge script: decision + usage + verifier outcome into one record per decision (`scripts/merge_traces.py`)

## Wednesday 2026-12-09: INTERIM due 21:00 UTC

- [ ] Play each incident yourself through to the debrief (yours)
- [ ] Baseline agent plays each incident; record agent and model
- [ ] `interim/PLAYS.md`: your play, the baseline's play, debrief scores, what the baseline did that you did not
- [ ] `interim/ADMISSION.md`: each incident's result and pass date
- [ ] `interim/world/`: the files loaded with Import & check
- [ ] `PREDICTIONS.md` (repo root): one probability per incident with reasons. **Do not edit after Wed 21:00 UTC**
- [ ] 🔒 Config **A** (pinned strongest) ×3 on the tuning set (needs keys)
- [ ] 🔒 Config **B** (pinned cheapest) ×1 on the tuning set (needs keys)
- [ ] Submit the repo link and the interim commit; interview with Parrot

## Thursday 2026-12-10: everything run on the tuning set

- [ ] Sub-task routing exercised in real runs (spec in trace, child usage recorded)
- [ ] `/route`, receipt and `/route off` checked in a real session
- [ ] Fit engine 2 weights from A/B traces (`scripts/fit_logreg.py` → `plugin/logreg-weights.json`)
- [ ] Injection test on ≥5 tasks (engine moved? floor held?)
- [ ] 🔒 Config **D** (plugin, engine 1) on the tuning set
- [ ] 🔒 Config **E** (plugin, engine 2) on the tuning set
- [ ] 🔒 Config **F** (Sonnet 5.5 in mini-swe-agent or terminus-2) on `tasks/tuning-f-subset.txt`
- [ ] Config C (pi-jev-router): **skipped**, no Vercel AI Gateway key (record in RESULTS and KNOWN_GAPS)

## Friday 2026-12-11: confidence intervals, freeze, draw

- [ ] Repeat runs: A and the best configuration ×3 per task
- [ ] Paired differences against A with 95% CIs; smallest detectable pass-rate drop
- [ ] Name the best configuration (D or E) in RESULTS.md **before the draw**
- [ ] Freeze plugin and policy; push the frozen tag
- [ ] Commit `HELDOUT.md` the moment the draw arrives
- [ ] Start held-out runs: A, B and the best configuration

## Saturday 2026-12-12: FINAL due 21:00 UTC

- [ ] Finish held-out runs; commit `runs/` and `traces/` (dated after the draw)
- [ ] `RESULTS.md`: tuning table for every configuration, held-out table, paired CIs, costs at prices paid plus repriced at the reference model (estimate), latency median/p90 per call and per task, switches, detectable drop, injection test
- [ ] `REPLAY.md`: one policy change, predicted effect, replay result over traces
- [ ] `DESIGN.md` (≤2 pages): engines and interface, routing levels and context each receives, switch-cost model, what each switch loses, compaction handling, mid-run finding
- [ ] `POLICY.md`: readable explanation of `policy/router-policy.yaml`
- [ ] `FAILURES.md`: every plugin failure seen this week, matched to the predicted incidents
- [ ] `CLAIMS.md` (each claim with confidence and file:lines) and `KNOWN_GAPS.md` (includes the Python-only tuning set against the multi-language held-out set)
- [ ] `MEMO.md` (one page, to the VP): recommendation first
- [ ] Frontier log entry: one harness, router or model new to you, tried on real work
- [ ] README: install command, run-any-configuration command, versions, credits
- [ ] Read your own held-out traces before the interview (5 drawn decisions)
- [ ] Submit the repo link, frozen tag and final commit; interview with Parrot
