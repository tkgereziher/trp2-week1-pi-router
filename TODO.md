# Week 1 TODO: The Routed Harness (revised brief)

Interim: **submitted** Wed 2026-12-09 (commits `547369f`, `f4a07cf`, `363627c`). Interview 5/5. Written assessment: scores held
provisional for missing realism citations and missing player-play evidence. Lesson for the final: every claim cites a file or a run.
Final due **Sat 2026-12-12 20:00 UTC** (70%).
Tick items as they land; each tick should point at the commit or file that proves it.
Legend: `[x]` done · `[ ]` open · `[~]` in progress · 🔒 blocked (reason given)

Revised brief: held-out ids come from the program team by Friday (same list for everyone). RESULTS.md reports
**only A, B and Best on those ids**. Tuning runs stay out of RESULTS.md.

## Done: Monday and Tuesday (platform) and Wednesday (interim)

- [x] Pi `@earendil-works/pi-coding-agent@1.8.0` and Harbor `0.28.0` pinned; Pi runs only in containers
- [x] Mid-run model change takes effect at the next LLM call, with method recorded (`docs/experiments/midrun/FINDING.md`)
- [x] Routers released since 5 Dec found and cited (`docs/PRIOR_ART.md`; code not reviewed)
- [x] Model pool (lean): Gemini 3.1 Flash-Lite + Claude Sonnet 5.5 (`policy/router-policy.yaml` v1.1.0)
- [x] Plugin: policy file, engine 1 (rules), engine 2 (logreg), cost model, signals, sub-task tool, `/route`, receipt, JSONL traces; 10 unit tests; offline smoke test
- [x] Harbor adapter `harbor_agent/routed_pi.py`: plugin auto-loaded, `gemini`→`google`, Node from a checksum-verified local tarball
- [x] Oracle end to end: reward 1.0 (`runs/monday-oracle-retry/`)
- [x] Pi + plugin end to end on Sonnet: reward 1.0, $0.0207; `plugin_loaded` record in a Harbor run (`runs/monday-pi-sonnet/`)
- [x] Run script for any configuration (`scripts/run_config.sh`, `configs/*.env`)
- [x] Interim: world + 3 admitted scenarios (`interim/world/`, `interim/ADMISSION.md`), `interim/SOURCES.md`, `PREDICTIONS.md` (**frozen: do not edit**)

## Thursday 2026-12-10: fix, tune, pick Best

- [x] **$0 rule (tutors' guide, 2026-12-11): new pair, policy v2.0.0.** A = Gemini 3.6 Flash (Google direct, free tier, $0.75/$3.75), B = Nemotron 3.5 Super VL `:free` (OpenRouter, reference $0.15/$0.47): 5× input, 8× output. Rejected: Hydrogen and 3.1 Flash-Lite (503), Sonnet (paid)
- [x] Receipts and traces report actual spend ($0 on `free_tier_providers`) next to reference cost at list price (`plugin/src/index.ts`)
- [x] Provider failover (routing on only): 2 errors in a row (429/503) or one 413 → nearest tier on the other provider, failed model rests 300 s, `failover` event logged (`plugin/src/policy.ts`, tests 13–14)
- [x] Adapter passes both providers' keys into routed trials at run time only, not into `runs/` (`harbor_agent/routed_pi.py`)
- [ ] OpenRouter key in `.env` (user); then one real ~33K-token Pi request + a tool call on each model before any run
- [ ] Gemini key's project confirmed free tier, no billing (user)
- [ ] KNOWN_GAPS: Monday's paid Sonnet smoke run ($0.0207) predates the $0 rule
- [~] Fix switch-cost model: new tokens priced as cache writes where the provider charges a write premium (`plugin/src/cost.ts`, test 11). Still to do: re-check estimates against reported usage from the tuning runs
- [x] Policy validation: missing or misspelled `step_up` / `step_down` / `no_switch` keys are rejected at load (`plugin/src/policy.ts`, test 12)
- [~] Docker Desktop running (16 CPUs) but memory 8 GB; ≥16 GB needed for 2 trials at once
- [ ] Pre-build tuning task images (no API cost)
- [ ] Tuning runs (stay out of RESULTS.md): D and E on a handful of tuning tasks, plus A and B on the same tasks for reference
- [ ] Results script: per-config figures from `runs/` and traces; flags "every call failed with a provider error" trials as infrastructure failures to re-run
- [ ] Trace merge: decision + usage + verifier outcome into one record per decision → `traces/`
- [ ] Name the Best engine (rules or logreg) with the tuning evidence behind it

## Friday 2026-12-11: held-out

- [x] Program team's list committed unchanged as `HELDOUT.md` (+ `tasks/heldout.txt`). `copier-org__copier-2646` was also in the tuning set: removed from it before any tuning run (`tasks/TUNING.md`). 4 of 5 are `_interface` tasks, which tuning excluded → KNOWN_GAPS
- [ ] Run A, B and Best on every held-out id; re-run infrastructure failures
- [ ] Commit `runs/` (A, B, Best: test result, reported usage, Best receipts) and `traces/` (Best decisions)

## Saturday 2026-12-12: FINAL due 20:00 UTC

- [ ] `RESULTS.md`: one table, A / B / Best on the held-out ids: passed/total; cost per passed task split cached input / uncached input / output; cache hit rate; median latency per LLM call; wall-clock per task; switches. Say plainly where Best did worse than A
- [ ] `DESIGN.md` (≤2 pages): engines and interface, routing levels and context each receives, switch-cost model, what each switch loses, compaction, mid-run finding
- [ ] `POLICY.md`: every rule matches the code (graded row by row)
- [ ] `FAILURES.md`: every plugin failure seen, matched to PREDICTIONS.md scenarios
- [ ] `CLAIMS.md` (each claim with confidence and the file or run that proves it; no claim without evidence, per interim feedback) and `KNOWN_GAPS.md` (incl. config C skipped; Python-only tuning against a held-out list of unknown languages)
- [ ] `MEMO.md` (one page, to the VP): recommendation first
- [ ] README: one install command, one run command, versions, adapter, credits
- [ ] Read the Best traces before the interview (5 drawn decisions: model, why, cost of staying)
- [ ] Submit the repo link and final commit; interview with Parrot
