"""Join router decisions with their usage and the verifier outcome: one record per decision.

    python scripts/merge_traces.py JOB_DIR [JOB_DIR ...]

For every trial in each Harbor job (runs/<CONFIG>-...), reads agent/router/router-trace.jsonl and
writes traces/<CONFIG>/<task>__<trial>.decisions.jsonl. Each line is a decision record with:
  usage      - the provider-reported usage of the call(s) that decision governed
  events     - failover / compaction / effort-change events between this decision and the next
  outcome    - the trial's verifier reward and whether the task passed
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def merge_trial(tdir: Path, cfg: str) -> Path | None:
    trace = tdir / "agent/router/router-trace.jsonl"
    result = tdir / "result.json"
    if not trace.exists():
        return None
    reward = None
    task = tdir.name.split("__")[0]
    if result.exists():
        r = json.loads(result.read_text(encoding="utf-8"))
        reward = ((r.get("verifier_result") or {}).get("rewards") or {}).get("reward")
        task = (r.get("task_id") or {}).get("name", task)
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
                d["usage"].append({k: e.get(k) for k in ("served_model", "served_matches_decision", "usage", "latency_ms", "stop_reason", "provider_error", "exit_code")})
        elif kind == "event" and decisions and e.get("event") not in ("plugin_loaded", "receipt"):
            decisions[-1]["events"].append({k: v for k, v in e.items() if k not in ("kind", "run_id", "task_id")})
    out_dir = ROOT / "traces" / cfg
    out_dir.mkdir(parents=True, exist_ok=True)
    out = out_dir / f"{task}__{tdir.name.split('__')[-1]}.decisions.jsonl"
    with out.open("w", encoding="utf-8", newline="\n") as f:
        for d in decisions:
            d["outcome"] = {"reward": reward, "passed": reward is not None and float(reward) >= 1.0}
            f.write(json.dumps(d) + "\n")
    return out


def main() -> None:
    for j in sys.argv[1:]:
        jdir = Path(j)
        cfg = jdir.name.split("-")[0]
        for tdir in sorted(p for p in jdir.iterdir() if p.is_dir()):
            out = merge_trial(tdir, cfg)
            if out:
                print(f"{tdir.name} -> {out.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
