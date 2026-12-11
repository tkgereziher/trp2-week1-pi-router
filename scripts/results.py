"""Build the held-out results table from Harbor runs and router traces.

    python scripts/results.py [--tasks tasks/heldout.txt] [--json out.json] JOB_DIR [JOB_DIR ...]

Each JOB_DIR is a Harbor job under runs/ whose name starts with its configuration letter
(A-..., B-..., D-...). For each configuration and task the LATEST valid trial counts; a trial is an
infrastructure failure (to re-run, not to score) when Harbor recorded an exception before the
verifier ran, when every model call failed with a provider error, or when the run ended because its
last model call failed with a provider error (Pi gives up on some errors, e.g. Gemini's free-tier 429).

Costs come from the router's per-call usage records (agent/router/router-trace.jsonl):
reference cost = tokens x published list price (policy price_overrides first, then Pi 1.8.0's
catalog), split into uncached input, cached input (cache reads) and output. Actual spend is the
billed amount the router recorded ($0 on free-tier providers).
"""
from __future__ import annotations

import argparse
import json
import statistics
from datetime import datetime
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parent.parent
CATALOG = ROOT / "plugin/node_modules/@earendil-works/pi-ai/dist/providers/data"
POLICY = yaml.safe_load((ROOT / "policy/router-policy.yaml").read_text(encoding="utf-8"))

_price_cache: dict[str, dict] = {}


def price(model: str) -> dict:
    """USD per 1M tokens for provider/model-id."""
    if model in _price_cache:
        return _price_cache[model]
    o = (POLICY.get("price_overrides") or {}).get(model) or {}
    provider, mid = model.split("/", 1)
    cat = {}
    f = CATALOG / f"{provider}.json"
    if f.exists():
        for group in json.loads(f.read_text(encoding="utf-8")).values():
            for m in group.values():
                if m.get("id") == mid:
                    cat = m.get("cost") or {}
                    break
            if cat:
                break
    p = {k: o.get(k, cat.get(k, 0.0)) for k in ("input", "output", "cacheRead", "cacheWrite")}
    p["source"] = "policy override" if o else ("pi-1.8.0 catalog" if cat else "unknown")
    _price_cache[model] = p
    return p


def ts(s: str | None) -> datetime | None:
    if not s:
        return None
    return datetime.fromisoformat(s.replace("Z", "+00:00"))


def trial_record(tdir: Path) -> dict | None:
    rf = tdir / "result.json"
    if not rf.exists():
        return None
    r = json.loads(rf.read_text(encoding="utf-8"))
    task = r["task_id"]["name"] if isinstance(r.get("task_id"), dict) else r.get("task_name", "").split("/")[-1]
    rewards = (r.get("verifier_result") or {}).get("rewards") or {}
    reward = rewards.get("reward")
    calls = []
    switches = failovers = 0
    trace = tdir / "agent/router/router-trace.jsonl"
    if trace.exists():
        for line in trace.read_text(encoding="utf-8").splitlines():
            try:
                e = json.loads(line)
            except json.JSONDecodeError:
                continue
            if e.get("kind") == "usage":
                calls.append(e)
            elif e.get("kind") == "event" and e.get("event") == "failover" and e.get("applied"):
                failovers += 1
    receipt = tdir / "agent/router/receipt.json"
    rec = json.loads(receipt.read_text(encoding="utf-8")) if receipt.exists() else {}
    switches = rec.get("switches", 0)

    # Successful calls only: provider errors failed, and "aborted" is the turn the call cap cut off
    # (0 output tokens, FAILURES.md F8). Neither is an answered LLM call.
    ok_calls = [c for c in calls if c.get("stop_reason") not in ("error", "aborted")]
    cost = {"uncached_input": 0.0, "cached_input": 0.0, "output": 0.0}
    billed = 0.0
    tok_in = tok_cached = 0
    for c in ok_calls:
        u = c.get("usage") or {}
        p = price(c.get("served_model") or "unknown/unknown")
        inp, cr, cw, out = (u.get("input") or 0), (u.get("cache_read") or 0), (u.get("cache_write") or 0), (u.get("output") or 0)
        write_rate = p["cacheWrite"] if p["cacheWrite"] > 0 else p["input"]
        cost["uncached_input"] += (inp * p["input"] + cw * write_rate) / 1e6
        cost["cached_input"] += cr * p["cacheRead"] / 1e6
        cost["output"] += out * p["output"] / 1e6
        billed += u.get("billed_usd") or 0.0
        tok_in += inp + cr + cw
        tok_cached += cr
    lat = [c["latency_ms"] for c in ok_calls if c.get("latency_ms")]

    ae = r.get("agent_execution") or {}
    wall = None
    if ae.get("started_at") and ae.get("finished_at"):
        wall = (ts(ae["finished_at"]) - ts(ae["started_at"])).total_seconds()
    exc = r.get("exception_info")
    infra = None
    if exc and reward is None:
        infra = f"harbor exception: {str(exc.get('exception_type') if isinstance(exc, dict) else exc)[:80]}"
    elif calls and not ok_calls:
        infra = "every model call failed with a provider error"
    elif calls and calls[-1].get("stop_reason") == "error" and (reward is None or float(reward) < 1.0):
        infra = f"run ended by a provider error: {(calls[-1].get('provider_error') or '')[:70]!r}"
    elif not calls and reward is None:
        infra = "no model calls and no verifier result"
    return {
        "task": task,
        "trial": tdir.name,
        "started_at": r.get("started_at"),
        "reward": reward,
        "passed": reward is not None and float(reward) >= 1.0,
        "infra_failure": infra,
        "calls": len(ok_calls),
        "failed_calls": sum(1 for c in calls if c.get("stop_reason") == "error"),
        "models": sorted({c.get("served_model") for c in ok_calls}),
        "switches": switches,
        "failovers": failovers,
        "reference_cost": cost,
        "actual_spend_usd": billed,
        "input_tokens": tok_in,
        "cached_tokens": tok_cached,
        "latencies_ms": lat,
        "wall_clock_s": wall,
    }


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("jobs", nargs="+")
    ap.add_argument("--tasks", default=str(ROOT / "tasks/heldout.txt"))
    ap.add_argument("--json")
    a = ap.parse_args()
    wanted = [l.strip().split("/")[-1] for l in Path(a.tasks).read_text().splitlines() if l.strip()]

    by_cfg: dict[str, dict[str, list[dict]]] = {}
    for j in a.jobs:
        jdir = Path(j)
        cfg = jdir.name.split("-")[0]
        for tdir in sorted(p for p in jdir.iterdir() if p.is_dir()):
            rec = trial_record(tdir)
            if rec and rec["task"] in wanted:
                by_cfg.setdefault(cfg, {}).setdefault(rec["task"], []).append(rec)

    out = {}
    rows = []
    for cfg in sorted(by_cfg):
        chosen, infra_list, missing = [], [], []
        for t in wanted:
            trials = sorted(by_cfg[cfg].get(t, []), key=lambda r: r["started_at"] or "")
            valid = [r for r in trials if not r["infra_failure"]]
            infra_list += [f"{r['task']} ({r['trial']}): {r['infra_failure']}" for r in trials if r["infra_failure"]]
            if valid:
                chosen.append(valid[-1])
            else:
                missing.append(t)
        n_pass = sum(r["passed"] for r in chosen)
        tot = {k: sum(r["reference_cost"][k] for r in chosen) for k in ("uncached_input", "cached_input", "output")}
        ref_total = sum(tot.values())
        lat = [x for r in chosen for x in r["latencies_ms"]]
        walls = [r["wall_clock_s"] for r in chosen if r["wall_clock_s"] is not None]
        tin = sum(r["input_tokens"] for r in chosen)
        summary = {
            "config": cfg,
            "scored": len(chosen),
            "passed": n_pass,
            "not_run_or_infra_only": missing,
            "infra_failures_seen": infra_list,
            "reference_cost_total_usd": ref_total,
            "reference_cost_split_usd": tot,
            "reference_cost_per_passed_task_usd": (ref_total / n_pass) if n_pass else None,
            "split_per_passed_task_usd": {k: v / n_pass for k, v in tot.items()} if n_pass else None,
            "actual_spend_usd": sum(r["actual_spend_usd"] for r in chosen),
            "cache_hit_rate": (sum(r["cached_tokens"] for r in chosen) / tin) if tin else 0.0,
            "median_latency_per_call_s": statistics.median(lat) / 1000 if lat else None,
            "median_wall_clock_per_task_s": statistics.median(walls) if walls else None,
            "switches": sum(r["switches"] for r in chosen),
            "failovers": sum(r["failovers"] for r in chosen),
            "calls": sum(r["calls"] for r in chosen),
            "failed_calls": sum(r["failed_calls"] for r in chosen),
            "per_task": [{k: r[k] for k in ("task", "trial", "reward", "passed", "calls", "failed_calls", "models", "switches", "failovers", "actual_spend_usd", "wall_clock_s")} | {"reference_cost_usd": sum(r["reference_cost"].values())} for r in chosen],
        }
        out[cfg] = summary
        sp = summary["split_per_passed_task_usd"]
        rows.append(
            f"| {cfg} | {n_pass}/{len(wanted)}"
            + (f" ({len(missing)} not run)" if missing else "")
            + f" | ${summary['actual_spend_usd']:.2f} | "
            + (f"${summary['reference_cost_per_passed_task_usd']:.4f} | ${sp['cached_input']:.4f} / ${sp['uncached_input']:.4f} / ${sp['output']:.4f}" if sp else "n/a (no task passed) | n/a")
            + f" | {summary['cache_hit_rate']*100:.1f}% | "
            + (f"{summary['median_latency_per_call_s']:.1f} s" if lat else "n/a")
            + " | "
            + (f"{summary['median_wall_clock_per_task_s']/60:.1f} min" if walls else "n/a")
            + f" | {summary['switches']} ({summary['failovers']} failover) |"
        )
    print("| Config | Passed | Actual spend | Reference cost per passed task | of which cached in / uncached in / output | Cache hit rate | Median latency per LLM call | Median wall-clock per task | Switches |")
    print("|---|---|---|---|---|---|---|---|---|")
    print("\n".join(rows))
    for cfg, s in out.items():
        for line in s["infra_failures_seen"]:
            print(f"[{cfg}] infrastructure failure (re-run): {line}")
        if s["not_run_or_infra_only"]:
            print(f"[{cfg}] no valid trial yet: {', '.join(s['not_run_or_infra_only'])}")
    if a.json:
        Path(a.json).write_text(json.dumps(out, indent=1), encoding="utf-8")


if __name__ == "__main__":
    main()
