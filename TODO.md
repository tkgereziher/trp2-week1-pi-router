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

- [x] **Final pair, policy v3.0.0 (2026-12-11 12:50 UTC): A = Gemini 3.5 Flash-Lite ($0.30/$2.50), B = Nemotron 3.5 Lightning `:free` (ref $0.025/$0.10): 12×/25×.** v2.0.0 failed on Gemini 3.6 Flash's 20 requests/day free limit; superseded runs in `runs/aborted/` (README there)
- [x] Request pacing in every config (Gemini 12/min, Nemotron 16/min): Gemini's per-minute 429 mentions "billing", which Pi 1.8.0 does not retry, so the task ends
- [x] ~~$0 rule (tutors' guide, 2026-12-11): new pair, policy v2.0.0.~~ A = Gemini 3.6 Flash (Google direct, free tier, $0.75/$3.75), B = Nemotron 3.5 Super VL `:free` (OpenRouter, reference $0.15/$0.47): 5× input, 8× output. Rejected: Hydrogen and 3.1 Flash-Lite (503), Sonnet (paid)
- [x] Receipts and traces report actual spend ($0 on `free_tier_providers`) next to reference cost at list price (`plugin/src/index.ts`)
- [x] Provider failover (routing on only): 2 errors in a row (429/503) or one 413 → nearest tier on the other provider, failed model rests 300 s, `failover` event logged (`plugin/src/policy.ts`, tests 13–14)
- [x] Adapter passes both providers' keys into routed trials at run time only, not into `runs/` (`harbor_agent/routed_pi.py`)
- [x] OpenRouter key in `.env`; real-size probes passed on both models: Nemotron 37,746 tokens → `read_file` call, 5.1 s, $0; Gemini 3.6 Flash 43,688 tokens → `read_file`, 4.3 s (`runs/probes/`). OpenRouter key is free tier: **50 requests/day**; user chose to stay at 50/day (no credit purchase)
- [x] Gemini key's project confirmed free tier, no billing (user, 2026-12-11)
- [ ] KNOWN_GAPS: Monday's paid Sonnet smoke run ($0.0207) predates the $0 rule
- [~] Fix switch-cost model: new tokens priced as cache writes where the provider charges a write premium (`plugin/src/cost.ts`, test 11). Still to do: re-check estimates against reported usage from the tuning runs
- [x] Policy validation: missing or misspelled `step_up` / `step_down` / `no_switch` keys are rejected at load (`plugin/src/policy.ts`, test 12)
- [x] Docker memory 16 GB (`~/.wslconfig` memory=16GB; was 8GB), 16 CPUs
- [-] Pre-build tuning task images: dropped (no tuning runs, see below)
- [-] Tuning runs: **dropped**. OpenRouter's 50 requests/day cannot cover B on the held-out set and tuning too; held-out runs come first → KNOWN_GAPS
- [x] Results script `scripts/results.py`: table from `runs/` + router traces; actual vs reference cost split cached/uncached/output; flags infra failures; reproduces Monday's receipt ($0.0207)
- [ ] Trace merge: decision + usage + verifier outcome into one record per decision → `traces/`
- [x] Best = **D (rules engine)**. E's logreg weights are a hand-set prior that was never fitted (needs B failures on tuning tasks, unaffordable on the free quota); rules are readable in the policy file → DESIGN, KNOWN_GAPS

## Friday 2026-12-11: held-out

- [x] Program team's list committed unchanged as `HELDOUT.md` (+ `tasks/heldout.txt`). `copier-org__copier-2646` was also in the tuning set: removed from it before any tuning run (`tasks/TUNING.md`). 4 of 5 are `_interface` tasks, which tuning excluded → KNOWN_GAPS
- [x] Free-tier guardrails, same in every config: pacing 12 req/min and 225K input tokens/min on Gemini, 16 req/min on Nemotron; Pi retry budget 8 from 4 s; cap = 20 **successful** calls in the plugin (FAILURES.md F1–F5)
- [x] **A held-out: 1/5** (copier passed), all 5 valid after re-running 3 token-limit failures, $0 actual, $0.40 reference per passed task (`c10e9ee`)
- [ ] B on hermes-webui-330 + pyinfra-1679 and Best (D) on all 5: queued for 2026-12-12 00:05 UTC (OpenRouter reset); B's other 3 = not run (quota)
- [ ] Commit `runs/` (A, B, Best: test result, reported usage, Best receipts) and `traces/` (Best decisions)

## Saturday 2026-12-12: FINAL due 20:00 UTC

- [ ] `RESULTS.md`: one table, A / B / Best on the held-out ids: passed/total; cost per passed task split cached input / uncached input / output; cache hit rate; median latency per LLM call; wall-clock per task; switches. Say plainly where Best did worse than A
- [x] `DESIGN.md` (≤2 pages): engines and interface, routing levels and context each receives, switch-cost model, what each switch loses, compaction, mid-run finding
- [x] `POLICY.md`: every rule matches the code (graded row by row)
- [~] `FAILURES.md`: F1–F6 and predictions scored; B and Best sections after Saturday's runs
- [ ] `CLAIMS.md` (each claim with confidence and the file or run that proves it; no claim without evidence, per interim feedback) and `KNOWN_GAPS.md` (incl. config C skipped; Python-only tuning against a held-out list of unknown languages)
- [ ] `MEMO.md` (one page, to the VP): recommendation first
- [x] README: one install command, one run command, versions, adapter, credits
- [ ] Read the Best traces before the interview (5 drawn decisions: model, why, cost of staying)
- [ ] Submit the repo link and final commit; interview with Parrot
