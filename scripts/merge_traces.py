"""Join router decisions with their usage and the verifier outcome: one record per decision.

    python scripts/merge_traces.py JOB_DIR [JOB_DIR ...]

For every trial in each Harbor job (runs/<CONFIG>-...), reads agent/router/router-trace.jsonl and
writes traces/<CONFIG>/<task>__<trial>.decisions.jsonl, then traces/<CONFIG>/summary.json.
Configuration D is Best. Each line is the plugin's decision record as written before the call
(engine input and output, policy rule, floor, stay/switch estimate, context loss), plus:

  usage           provider-reported usage of every call attempt that decision governed
  events          failover / compaction / effort-change / pacing / call-cap events up to the next decision
  estimate_check  the estimate against what the provider reported for the first answered call:
                    path              "stay" or "switch": which side of the estimate was taken
                    predicted_usd     stayUsd or switchUsd
                    actual_usd        reference cost of the answered call (same list prices)
                    actual_over_predicted
                    predicted_warm    the estimate's cache-warm flag for the model that served
                    predicted_cached_tokens   prefixTokens if predicted warm, else 0
                    actual_cached_tokens      provider-reported cache_read
                    actual_prompt_tokens      input + cache_read + cache_write
  outcome         the trial's verifier reward, whether the task passed, and whether this trial is
                  the one RESULTS.md scores (latest valid trial per task; see scripts/results.py)
"""
from __future__ import annotations

import importlib.util
import json
import statistics
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

_spec = importlib.util.spec_from_file_location("results", ROOT / "scripts/results.py")
results = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(results)  # type: ignore[union-attr]

ANSWERED = lambda u: u.get("stop_reason") not in ("error", "aborted")  # noqa: E731


def estimate_check(d: dict) -> dict | None:
    est = d.get("estimate")
    answered = next((u for u in d["usage"] if ANSWERED(u)), None)
    if not est or answered is None or d.get("level") != "call":
        return None
    served = answered.get("served_model")
    path = "switch" if served == est.get("toModel") and est.get("toModel") != est.get("fromModel") else "stay"
    predicted = est["switchUsd"] if path == "switch" else est["stayUsd"]
    warm = est["cacheWarmTo"] if path == "switch" else est["cacheWarmFrom"]
    u = answered.get("usage") or {}
    actual = u.get("reference_cost_usd")
    prompt = (u.get("input") or 0) + (u.get("cache_read") or 0) + (u.get("cache_write") or 0)
    return {
        "path": path,
        "served_model": served,
        "predicted_usd": predicted,
        "actual_usd": actual,
        "actual_over_predicted": round(actual / predicted, 3) if predicted and actual is not None else None,
        "predicted_warm": warm,
        "predicted_cached_tokens": est["prefixTokens"] if warm else 0,
        "actual_cached_tokens": u.get("cache_read") or 0,
        "actual_prompt_tokens": prompt,
    }


def merge_trial(tdir: Path, cfg: str, scored_trials: set[str]) -> tuple[Path, list[dict]] | None:
    trace = tdir / "agent/router/router-trace.jsonl"
    result = tdir / "result.json"
    if not trace.exists():
        return None
    reward = None
    task = tdir.name.split("__")[0]
    if result.exists():
        r = json.loads(result.read_text(encoding="utf-8"))
        reward = ((r.get("verifier_result") or {}).get("rewards") or {}).get("reward")
        task = (r.get("task_id") or {}).get("name", task).split("/")[-1]
    decisions: list[dict] = []
    by_id: dict[str, dict] = {}
    for line in trace.read_text(encoding="utf-8").splitlines():
        try:
            e = json.loads(line)
        except json.JSONDecodeError:
            continue
        kind = e.get("kind")
        if kind == "decision":
            e["usage"] = []
            e["events"] = []
            decisions.append(e)
            by_id[e["decision_id"]] = e
        elif kind == "usage":
            d = by_id.get(e.get("decision_id") or "")
            if d is not None:
                d["usage"].append({k: e.get(k) for k in ("ts", "served_model", "served_matches_decision", "usage", "latency_ms", "stop_reason", "provider_error", "level", "exit_code") if k in e})
        elif kind == "event" and decisions and e.get("event") not in ("plugin_loaded", "receipt"):
            decisions[-1]["events"].append({k: v for k, v in e.items() if k not in ("kind", "run_id", "task_id")})
    out_dir = ROOT / "traces" / cfg
    out_dir.mkdir(parents=True, exist_ok=True)
    out = out_dir / f"{task}__{tdir.name.split('__')[-1]}.decisions.jsonl"
    scored = tdir.name in scored_trials
    with out.open("w", encoding="utf-8", newline="\n") as f:
        for d in decisions:
            d["estimate_check"] = estimate_check(d)
            d["outcome"] = {"reward": reward, "passed": reward is not None and float(reward) >= 1.0, "scored_in_results": scored}
            f.write(json.dumps(d) + "\n")
    return out, decisions


def summarise(cfg: str, per_trial: dict[str, list[dict]], scored_trials: set[str]) -> dict:
    ds = [d for t, dl in per_trial.items() if t in scored_trials for d in dl]
    checks = [d["estimate_check"] for d in ds if d["estimate_check"]]
    ratios = [c["actual_over_predicted"] for c in checks if c["actual_over_predicted"] is not None]
    # cache prediction: did "warm" line up with the provider serving cached tokens?
    warm_hit = sum(1 for c in checks if c["predicted_warm"] and c["actual_cached_tokens"] > 0)
    warm_miss = sum(1 for c in checks if c["predicted_warm"] and c["actual_cached_tokens"] == 0)
    cold_hit = sum(1 for c in checks if not c["predicted_warm"] and c["actual_cached_tokens"] > 0)
    cold_miss = sum(1 for c in checks if not c["predicted_warm"] and c["actual_cached_tokens"] == 0)
    pred_cached = sum(c["predicted_cached_tokens"] for c in checks)
    act_cached = sum(c["actual_cached_tokens"] for c in checks)
    rules: dict[str, int] = {}
    for d in ds:
        r = (d.get("policy") or {}).get("rule", "?")
        rules[r] = rules.get(r, 0) + 1
    model_switches = [d for d in ds if d.get("switched_model") and d.get("applied") and d.get("level") == "call"]
    # Pi's own effort_change events, minus the first decision's placement (Pi launches at its
    # default effort, then the start tier sets the policy's) and the ones a failover causes.
    effort_changes = failovers = 0
    for t, dl in per_trial.items():
        if t not in scored_trials:
            continue
        for i, d in enumerate(dl):
            evs = d["events"]
            fo = sum(1 for e in evs if e.get("event") == "failover" and e.get("applied"))
            failovers += fo
            if i > 0:
                effort_changes += max(0, sum(1 for e in evs if e.get("event") == "effort_change") - fo)
    return {
        "config": cfg,
        "scored_trials": sorted(t for t in per_trial if t in scored_trials),
        "decisions": len(ds),
        "rules_fired": dict(sorted(rules.items(), key=lambda kv: -kv[1])),
        "model_switches_by_policy": len(model_switches),
        "effort_changes": effort_changes,
        "failovers": failovers,
        "subtask_decisions": sum(1 for d in ds if d.get("level") == "subtask"),
        "served_matches_decision": {
            "true": sum(1 for d in ds for u in d["usage"] if ANSWERED(u) and u.get("served_matches_decision") is True),
            "false": sum(1 for d in ds for u in d["usage"] if ANSWERED(u) and u.get("served_matches_decision") is False),
        },
        "estimate_vs_reported": {
            "calls_checked": len(checks),
            "by_path": {p: sum(1 for c in checks if c["path"] == p) for p in ("stay", "switch")},
            "actual_over_predicted_cost": {
                "median": statistics.median(ratios) if ratios else None,
                "p10": statistics.quantiles(ratios, n=10)[0] if len(ratios) >= 10 else None,
                "p90": statistics.quantiles(ratios, n=10)[-1] if len(ratios) >= 10 else None,
            },
            "cache_prediction": {"warm_and_cached": warm_hit, "warm_but_not_cached": warm_miss,
                                 "cold_but_cached": cold_hit, "cold_and_not_cached": cold_miss},
            "cached_tokens_predicted": pred_cached,
            "cached_tokens_reported": act_cached,
        },
    }


def main() -> None:
    jobs = [Path(j) for j in sys.argv[1:]]
    if not jobs:
        print(__doc__)
        sys.exit(2)
    # Which trial RESULTS.md scores for each task: the same rule as scripts/results.py.
    by_cfg: dict[str, dict[str, list[dict]]] = {}
    tdirs: dict[str, list[Path]] = {}
    for jdir in jobs:
        cfg = jdir.name.split("-")[0]
        for tdir in sorted(p for p in jdir.iterdir() if p.is_dir()):
            tdirs.setdefault(cfg, []).append(tdir)
            rec = results.trial_record(tdir)
            if rec:
                by_cfg.setdefault(cfg, {}).setdefault(rec["task"], []).append(rec)
    scored: set[str] = set()
    for cfg, tasks in by_cfg.items():
        for trials in tasks.values():
            valid = [r for r in sorted(trials, key=lambda r: r["started_at"] or "") if not r["infra_failure"]]
            if valid:
                scored.add(valid[-1]["trial"])

    for cfg, dirs in tdirs.items():
        per_trial: dict[str, list[dict]] = {}
        for tdir in dirs:
            got = merge_trial(tdir, cfg, scored)
            if got:
                out, decisions = got
                per_trial[tdir.name] = decisions
                print(f"{tdir.name} -> {out.relative_to(ROOT).as_posix()}{'' if tdir.name in scored else '  (not scored)'}")
        summary = summarise(cfg, per_trial, scored)
        (ROOT / "traces" / cfg / "summary.json").write_text(json.dumps(summary, indent=1) + "\n", encoding="utf-8", newline="\n")
        print(json.dumps(summary, indent=1))


if __name__ == "__main__":
    main()
