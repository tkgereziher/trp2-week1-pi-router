// Append-only JSONL trace. Three record kinds share one file:
//   decision  - engine input/output, policy rule, stay/switch estimate   (written before the call)
//   usage     - provider-reported tokens for the call that decision governed (written after)
//   event     - compaction, manual model change, routing on/off, sub-task, receipt
// scripts/merge_traces.py joins decision + usage + the Harbor verifier outcome into
// one record per decision (traces/<config>/<task>.decisions.jsonl).
import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

export class TraceWriter {
  readonly file: string;
  private seq = 0;
  constructor(
    dir: string,
    private readonly runId: string,
    private readonly taskId: string,
  ) {
    mkdirSync(dir, { recursive: true });
    this.file = join(dir, "router-trace.jsonl");
  }

  nextId(prefix: string): string {
    this.seq++;
    return `${this.runId}:${prefix}${String(this.seq).padStart(4, "0")}`;
  }

  write(kind: "decision" | "usage" | "event", rec: Record<string, unknown>): void {
    const line = JSON.stringify({ kind, ts: new Date().toISOString(), run_id: this.runId, task_id: this.taskId, ...rec });
    try {
      appendFileSync(this.file, line + "\n");
    } catch {
      // tracing must never break the agent
    }
  }
}
