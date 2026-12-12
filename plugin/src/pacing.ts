// Shared pacing ledger (v3.1). Each Pi process appends one JSON line per request it sends:
//   {"t": epoch ms, "pid": process id, "model": "provider/id", "key": key number, "tokens": input tokens}
// Before sending, a process reads the other processes' lines for the same model and key from the last
// minute, so two sessions (or a parent and its sub-task) on one machine stay under one free-tier limit
// together. Policy v3.0.0 paced each process on its own (KNOWN_GAPS.md, "Pacing is per process").
// Harbor trials run in separate containers, so the ledger does not reach across trials unless they
// share PI_ROUTER_PACE_FILE on a mounted volume.
import { appendFileSync, existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export interface LedgerEntry {
  t: number;
  pid: number;
  model: string;
  key: number;
  tokens: number;
}

export function ledgerPath(): string {
  return process.env.PI_ROUTER_PACE_FILE ?? join(tmpdir(), "pi-copperline-router-pace.jsonl");
}

/** Other processes' requests to `model` on key number `key` within the last `windowMs`. Bad lines are skipped. */
export function othersRecent(text: string, model: string, key: number, pid: number, now: number, windowMs = 60_000): LedgerEntry[] {
  const out: LedgerEntry[] = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      const e = JSON.parse(line) as LedgerEntry;
      if (e.model === model && e.key === key && e.pid !== pid && typeof e.t === "number" && now - e.t < windowMs && now >= e.t) out.push(e);
    } catch {
      /* a torn line from a concurrent write: ignore */
    }
  }
  return out;
}

export function readOthers(model: string, key: number, now: number): LedgerEntry[] {
  const p = ledgerPath();
  try {
    if (!existsSync(p)) return [];
    return othersRecent(readFileSync(p, "utf8"), model, key, process.pid, now);
  } catch {
    return [];
  }
}

export function appendEntry(e: LedgerEntry): void {
  const p = ledgerPath();
  try {
    appendFileSync(p, JSON.stringify(e) + "\n");
    // keep the file small: past 512 KB, rewrite it with the last two minutes only
    if (statSync(p).size > 512 * 1024) {
      const keep = readFileSync(p, "utf8")
        .split("\n")
        .filter((l) => {
          try {
            return e.t - (JSON.parse(l) as LedgerEntry).t < 120_000;
          } catch {
            return false;
          }
        });
      writeFileSync(p, keep.join("\n") + "\n");
    }
  } catch {
    /* pacing must never stop Pi */
  }
}
