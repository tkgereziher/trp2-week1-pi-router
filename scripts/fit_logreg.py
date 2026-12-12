"""Fit engine 2's logistic-regression weights from tuning-set runs (policy v3.1).

    python scripts/fit_logreg.py --features runs/D-tuning-* --labels runs/B-tuning-* [--out plugin/logreg-weights.json]
    python scripts/fit_logreg.py --selftest

Model: P(the task needs the strongest tier) = sigmoid(bias + w . x), x = the session features the router
logs with every decision (`engine.input.features` in router-trace.jsonl), each capped at 10 like the engine.
Label per task: 1 if configuration B (the cheapest model alone) FAILED the task, 0 if it passed: a task the
cheap model solves did not need the strong one. Every decision of a task gets that task's label.

Held-out tasks are refused: any task id in tasks/heldout.txt stops the script. Fitting on them would tune
the router on the evaluation set. Until tuning runs exist (KNOWN_GAPS.md: none were affordable on the free
quota), the engine keeps its hand-set prior.

Output: the LogRegWeights JSON that plugin/src/engines/logreg.ts reads (the adapter uploads
plugin/logreg-weights.json when it exists). Pure Python, no dependencies.
"""
from __future__ import annotations

import argparse
import json
import math
import random
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
FEATURES = [
    "consecutiveFailedCommands",
    "failingTestRuns",
    "maxSameFileEdits",
    "turnsWithoutProgress",
    "cleanTurnsInARow",
    "passingTestRuns",
    "filesTouched",
]
CAP = 10.0


def heldout_ids() -> set[str]:
    f = ROOT / "tasks" / "heldout.txt"
    # ids are listed as "swe-rebench/<task>"; compare base names
    return {l.strip().rsplit("/", 1)[-1] for l in f.read_text(encoding="utf-8").splitlines() if l.strip() and not l.startswith("#")} if f.exists() else set()


def task_of(trial_dir: Path) -> str | None:
    cfg = trial_dir / "config.json"
    if cfg.exists():
        try:
            c = json.loads(cfg.read_text(encoding="utf-8"))
            name = (c.get("task") or {}).get("path") or (c.get("task") or {}).get("name")
            if name:
                return Path(str(name)).name
        except (json.JSONDecodeError, AttributeError):
            pass
    # fall back to the trial folder name: <task>__<suffix>
    return trial_dir.name.rsplit("__", 1)[0] or None


def trials(job_dirs: list[str]):
    for j in job_dirs:
        for t in sorted(Path(j).glob("*/")):
            if (t / "result.json").exists():
                yield t


def labels_from(job_dirs: list[str]) -> dict[str, int]:
    out: dict[str, int] = {}
    for t in trials(job_dirs):
        r = json.loads((t / "result.json").read_text(encoding="utf-8"))
        reward = ((r.get("verifier_result") or {}).get("rewards") or {}).get("reward")
        if reward is None:
            continue  # no verdict (infrastructure failure): no label
        out[task_of(t)] = 0 if float(reward) >= 1.0 else 1
    return out


def rows_from(job_dirs: list[str]) -> list[tuple[str, list[float]]]:
    rows = []
    for t in trials(job_dirs):
        tr = t / "agent" / "router" / "router-trace.jsonl"
        if not tr.exists():
            continue
        task = task_of(t)
        for line in tr.read_text(encoding="utf-8").splitlines():
            try:
                e = json.loads(line)
            except json.JSONDecodeError:
                continue
            f = (((e.get("engine") or {}).get("input") or {}).get("features")) if e.get("kind") == "decision" else None
            if f:
                rows.append((task, [min(float(f.get(k, 0)), CAP) for k in FEATURES]))
    return rows


def fit(X: list[list[float]], y: list[int], l2: float = 0.1, lr: float = 0.05, epochs: int = 2000) -> tuple[float, list[float]]:
    """Batch gradient descent on the L2-regularised log loss."""
    n, d = len(X), len(X[0])
    w, b = [0.0] * d, 0.0
    for _ in range(epochs):
        gw, gb = [0.0] * d, 0.0
        for xi, yi in zip(X, y):
            z = b + sum(wj * xj for wj, xj in zip(w, xi))
            p = 1 / (1 + math.exp(-max(-30, min(30, z))))
            err = p - yi
            gb += err
            for j in range(d):
                gw[j] += err * xi[j]
        b -= lr * gb / n
        w = [wj - lr * (gwj / n + l2 * wj) for wj, gwj in zip(w, gw)]
    return b, w


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--features", nargs="*", default=[], help="job dirs with routed runs (decision features)")
    ap.add_argument("--labels", nargs="*", default=[], help="job dirs with configuration B runs (labels)")
    ap.add_argument("--out", default=str(ROOT / "plugin" / "logreg-weights.json"))
    ap.add_argument("--version", default="fit-1")
    ap.add_argument("--selftest", action="store_true")
    a = ap.parse_args()

    if a.selftest:
        rnd = random.Random(0)
        X, y = [], []
        for _ in range(400):  # failures push towards "needs strong", clean turns away
            x = [rnd.randint(0, 4), rnd.randint(0, 3), rnd.randint(0, 4), rnd.randint(0, 6), rnd.randint(0, 6), rnd.randint(0, 2), rnd.randint(1, 8)]
            z = -1 + 0.8 * x[0] + 0.9 * x[1] - 0.5 * x[4]
            y.append(1 if rnd.random() < 1 / (1 + math.exp(-z)) else 0)
            X.append([float(v) for v in x])
        b, w = fit(X, y)
        assert w[0] > 0.3 and w[1] > 0.3 and w[4] < -0.2, (b, w)
        print("selftest ok:", {k: round(v, 2) for k, v in zip(FEATURES, w)}, "bias", round(b, 2))
        return 0

    if not a.features or not a.labels:
        ap.error("--features and --labels are required (or --selftest)")
    held = heldout_ids()
    labels = labels_from(a.labels)
    rows = rows_from(a.features)
    bad = sorted(({t for t, _ in rows} | set(labels)) & held)
    if bad:
        print(f"refusing: held-out task(s) in the input: {', '.join(bad)}. Fit on tuning tasks only.", file=sys.stderr)
        return 2
    data = [(x, labels[t]) for t, x in rows if t in labels]
    if len({yy for _, yy in data}) < 2:
        print(f"refusing: need tasks B both passed and failed (got {len(data)} decisions, labels {sorted({yy for _, yy in data})})", file=sys.stderr)
        return 2
    b, w = fit([x for x, _ in data], [yy for _, yy in data])
    out = {"version": a.version, "bias": round(b, 4), "weights": {k: round(v, 4) for k, v in zip(FEATURES, w)}, "lo": 0.3, "hi": 0.65,
           "fitted_on": {"decisions": len(data), "tasks": sorted({t for t, _ in rows if t in labels})}}
    Path(a.out).write_text(json.dumps(out, indent=1), encoding="utf-8")
    print(f"wrote {a.out}: {len(data)} decisions from {len(out['fitted_on']['tasks'])} tasks")
    return 0


if __name__ == "__main__":
    sys.exit(main())
