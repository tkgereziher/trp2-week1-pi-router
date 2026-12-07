"""Select the tuning set from Harbor's swe-rebench/swe-rebench-leaderboard dataset.

Reproducible: same dataset version + same seed -> same list.

    harbor dataset download swe-rebench/swe-rebench-leaderboard -o <dir>
    python scripts/select_tuning.py <dir>/swe-rebench-leaderboard

Rules (fixed before any tuning run):
  * windows older than the held-out window: issue created 2026-01-01 .. 2026-05-14
    (held-out window starts 2026-05-15; no leaderboard task is dated after 2026-05-12)
  * skip `_interface` variants (a different task format) and patches over 300 changed lines
  * stratify by size of the reference patch (changed lines), so routing sees both
    small mechanical fixes and long debugging sessions:
        small  <= 14 lines   -> 7 tasks
        medium 15..42 lines  -> 7 tasks
        large  43..300 lines -> 6 tasks
    (14 and 42 are the 25th and 75th percentiles of the candidate pool)
  * at most one task per repository
  * the first 10 of the list (in the order written) are the configuration-F subset
"""

from __future__ import annotations

import json
import random
import re
import sys
import tomllib
from pathlib import Path

SEED = 20261207
WINDOW = ("2026-01-01", "2026-05-15")  # [start, end)
STRATA = [("small", 0, 14, 7), ("medium", 15, 42, 7), ("large", 43, 300, 6)]


def index(root: Path) -> list[dict]:
    rows = []
    for t in sorted(root.iterdir()):
        cfg = t / "tests" / "config.json"
        if not cfg.exists():
            continue
        c = json.loads(cfg.read_text(encoding="utf-8"))
        tomllib.loads((t / "task.toml").read_text(encoding="utf-8"))  # validate
        patch = c["patch"]
        lines = sum(
            1
            for ln in patch.splitlines()
            if ln[:1] in "+-" and not ln.startswith(("+++", "---"))
        )
        rows.append(
            {
                "task": t.name,
                "repo": c["repo"],
                "created": c["created_at"][:10],
                "files": len(re.findall(r"^diff --git", patch, re.M)),
                "lines": lines,
                "fail_to_pass": len(c["FAIL_TO_PASS"]),
                "interface": bool(c.get("interface")),
            }
        )
    return rows


def select(rows: list[dict]) -> list[dict]:
    pool = [
        r
        for r in rows
        if WINDOW[0] <= r["created"] < WINDOW[1] and not r["interface"] and r["lines"] <= 300
    ]
    rng = random.Random(SEED)
    rng.shuffle(pool)
    used: set[str] = set()
    picked: dict[str, list[dict]] = {name: [] for name, *_ in STRATA}
    for name, lo, hi, n in STRATA:
        for r in pool:
            if len(picked[name]) == n:
                break
            if lo <= r["lines"] <= hi and r["repo"] not in used:
                picked[name].append({**r, "stratum": name})
                used.add(r["repo"])
    # interleave strata so any prefix (e.g. the 10-task F subset) stays mixed
    out: list[dict] = []
    for i in range(max(n for *_, n in STRATA)):
        for name, *_ in STRATA:
            if i < len(picked[name]):
                out.append(picked[name][i])
    return out


if __name__ == "__main__":
    chosen = select(index(Path(sys.argv[1])))
    json.dump(chosen, sys.stdout, indent=1)
    print()
