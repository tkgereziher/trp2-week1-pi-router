# Copperline routed harness: a model router for Pi

A Pi plugin that picks a model and reasoning effort for every LLM call and every sub-task. A policy file a
non-engineer can read decides; swappable engines only advise. Every switch is priced against the warm prompt
cache before it happens, and every decision is written to a JSONL trace.

**Final submission (2026-12-12).** Results on the five held-out tasks: [RESULTS.md](RESULTS.md). Recommendation to the VP:
[MEMO.md](MEMO.md). How it works: [DESIGN.md](DESIGN.md). Every rule: [POLICY.md](POLICY.md). Claims and their evidence:
[CLAIMS.md](CLAIMS.md). Failures: [FAILURES.md](FAILURES.md). What is not shown: [KNOWN_GAPS.md](KNOWN_GAPS.md).

> **Branch `v3.1-fixes`:** plugin 0.2.0 and policy v3.1.0 fix what the held-out runs showed ([CHANGES-v3.1.md](CHANGES-v3.1.md)).
> They are **not evaluated** on any task; every result above is v3.0.0, on `master`. POLICY.md on this branch describes v3.1.0.

**Spend: $0.** Both models run on free tiers: Gemini 3.5 Flash-Lite (Google AI Studio) and Nemotron 3.5 Lightning `:free`
(OpenRouter). Every call also records a reference cost at published list prices.

## Install and run

```bash
# install (once): Python venv with Harbor, the plugin, and the Node tarball the adapter uploads
python -m venv .venv && .venv/Scripts/pip install harbor==0.28.0 pyyaml && npm --prefix plugin ci && npm --prefix plugin run build && scripts/fetch_node.sh

# run: one configuration on the held-out tasks, 20 model calls max per task
MAX_TURNS=20 scripts/run_config.sh D tasks/heldout.txt 1 heldout
```

Keys go in `.env` at the repo root (git-ignored): `GEMINI_API_KEY` (AI Studio free-tier project) and
`OPENROUTER_API_KEY`. On Linux or macOS use `.venv/bin/pip`. Then rebuild the table with
`python scripts/results.py runs/A-heldout-* runs/B-heldout-* runs/D-heldout-*`.

## Pinned platform

| Component | Version | Notes |
|---|---|---|
| Pi | `@earendil-works/pi-coding-agent@1.8.0` | Needs Node ≥ 22.19. Runs only in containers. |
| Harbor | `harbor==0.28.0` | Stock `Pi` adapter, `harbor/agents/installed/pi.py` |
| Dataset | `swe-rebench/swe-rebench-leaderboard@sha256:c90d7716…` | Held-out ids in `HELDOUT.md`, `tasks/heldout.txt` |
| Policy | `policy/router-policy.yaml` v3.1.0 on this branch (v3.0.0 on `master`, which produced the results) | Rules in `POLICY.md` |
| Agent adapter | `harbor_agent.routed_pi:RoutedPi` | Subclass of Harbor's `Pi`; installs the plugin through Pi's extension auto-discovery |

## Layout

| Path | What |
|---|---|
| `policy/router-policy.yaml` | **The policy**: tiers, floors, ceilings, step-up/down and no-switch rules |
| `plugin/src/policy.ts` | Applies the policy to engine advice. Floors are applied last |
| `plugin/src/engines/rules.ts` | Engine 1: hand-written rules over session signals and task text (no LLM) |
| `plugin/src/engines/logreg.ts` | Engine 2: logistic regression over session features only (no LLM) |
| `plugin/src/cost.ts` | Prices stay against switch from prefix size, cache warmth and catalog prices |
| `plugin/src/signals.ts` | Failed commands, failing tests, repeated edits, turns without progress |
| `plugin/src/subtask.ts` | Level-2 routing: the `delegate` tool runs a fresh Pi on a written spec |
| `plugin/src/index.ts` | Pi wiring: `turn_start` decision, `/route`, receipt, traces |
| `harbor_agent/routed_pi.py` | Harbor agent used for every configuration (routing on or pinned) |
| `docs/experiments/midrun/` | Monday finding: a mid-run model change takes effect at the next call |
| `docs/experiments/smoke/` | Offline end-to-end smoke test of the plugin in Pi 1.8.0 |
| `docs/PRIOR_ART.md` | Pi routers found on Monday (not yet reviewed) |
| `scripts/run_config.sh` | Runs one configuration through Harbor (`MAX_TURNS`, `N_CONCURRENT`, `DRY_RUN`) |
| `scripts/results.py` | Builds the RESULTS table from `runs/` and router traces; flags infrastructure failures |
| `scripts/merge_traces.py` | One record per decision (decision + usage + verifier outcome) → `traces/` |
| `runs/probes/` | Real-size (~33K-token) tool-call probes of both models, 2026-12-11 |

## Build and test

```bash
npm --prefix plugin install && npm --prefix plugin run build   # -> plugin/dist/router.js
npm --prefix plugin test                                        # unit tests (policy, cost, engines, signals)
```

Offline smoke test in a container (no keys, `--network none`):

```bash
cd docs/experiments
docker build -t midrun-pi:1.8.0 midrun
docker run --rm --network none -v $PWD/midrun:/exp -v $PWD/smoke:/smoke \
  -v $PWD/../../plugin/dist:/plugin -v $PWD/smoke/out:/out midrun-pi:1.8.0 bash /smoke/run.sh
```

## Run a configuration

One command runs any configuration (A–F) through Harbor on a list of tasks. Settings for each live in
`configs/<X>.env`.

```bash
scripts/fetch_node.sh                          # once per machine: Node tarball for the Pi install (sha256-checked)
npm --prefix plugin run build                  # build the plugin the adapter uploads
scripts/run_config.sh A tasks/heldout.txt 1 heldout   # config A, the 5 held-out tasks
scripts/run_config.sh F                        # config F defaults to tasks/tuning-f-subset.txt
DRY_RUN=1 scripts/run_config.sh D              # validate only
```

| Config | What runs | Settings |
|---|---|---|
| A | Pi pinned to Gemini 3.5 Flash-Lite, default effort (baseline) | `configs/A.env` |
| B | Pi pinned to Nemotron 3.5 Lightning `:free` (OpenRouter) | `configs/B.env` |
| C | pi-jev-router: **skipped** (no Vercel AI Gateway key for Jev) | `configs/C.env` |
| D | Pi + router, engine 1 (rules): **Best** | `configs/D.env` |
| E | Pi + router, engine 2 (logreg) | `configs/E.env` |
| F | mini-swe-agent, harness comparison: not run (no tuning runs, see KNOWN_GAPS) | `configs/F.env` |

Provider keys go in `.env` at the repo root (git-ignored): `GEMINI_API_KEY`, `OPENROUTER_API_KEY`.
Results land in `runs/<config>-<label>-<timestamp>/`; router traces and receipts in each trial's `agent/router/`.

## Engineer controls

- `/route` shows the latest decisions in plain words and the current state.
- `/route off` turns routing off and pins Pi to `pinned.model` from the policy. `/route on` resumes routing.
- `/route receipt` shows the model mix, actual spend, reference cost at list price, failovers and cache hit rate.
- Picking a model by hand with `/model` pauses routing until `/route on`.
- Setting `PI_ROUTER_OFF=1` starts a session with routing off.

## Credits

All code here was written for this project, with an AI coding agent. No third-party router code is used.
`docs/experiments/midrun/switcher.ts` follows the extension examples in Pi's documentation.
The sub-task runner follows the approach of Pi's `examples/extensions/subagent` (MIT): a child process
started with `--mode json -p --no-session`. The code is new.
The provider-error handling (back off, then switch provider; log every switch) follows the program tutors' free-key
guide of 2026-12-11. The model pair, probes and failover code are this project's own.
