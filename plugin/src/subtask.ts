// Level 2 routing: a sub-task handed to a fresh Pi process with a written spec
// instead of the parent's history. The child starts with a cold cache, so this is
// the cheap moment to pick a different (usually cheaper) model.
//
// What the child receives: Pi's own system prompt and tools, plus ONLY the spec
// below. It does not see the parent's conversation, thinking, or tool outputs.
import { spawn } from "node:child_process";

export interface SubtaskSpec {
  goal: string;
  context: string; // what the parent already knows: relevant files, findings, ruled-out causes
  files?: string[];
  constraints?: string;
  done_when: string; // acceptance check the child must satisfy
}

export function renderSpec(s: SubtaskSpec): string {
  return [
    "You are doing one well-defined sub-task for a parent agent. You do not have its history; everything you need is below.",
    `## Goal\n${s.goal}`,
    `## What is already known\n${s.context}`,
    s.files?.length ? `## Files to start from\n${s.files.map((f) => `- ${f}`).join("\n")}` : "",
    s.constraints ? `## Constraints\n${s.constraints}` : "",
    `## Done when\n${s.done_when}`,
    "When finished, reply with: what you changed (files), what you verified and how, and anything left undone.",
  ].filter(Boolean).join("\n\n");
}

export interface ChildUsage {
  calls: number;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  costUsd: number;
}

export interface ChildResult {
  exitCode: number | null;
  finalText: string;
  usage: ChildUsage;
  stderrTail: string;
}

export function runChild(
  piBin: string,
  model: string,
  effort: string,
  prompt: string,
  cwd: string,
  env: NodeJS.ProcessEnv,
  signal?: AbortSignal,
): Promise<ChildResult> {
  const args = ["--mode", "json", "-p", "--no-session", "--model", model, "--thinking", effort, prompt];
  return new Promise((resolve) => {
    const proc = spawn(piBin, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
    const usage: ChildUsage = { calls: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, costUsd: 0 };
    let finalText = "";
    let buf = "";
    let err = "";
    const onAbort = () => proc.kill("SIGTERM");
    signal?.addEventListener("abort", onAbort, { once: true });
    proc.stdout.on("data", (d: Buffer) => {
      buf += d.toString();
      let i: number;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        let ev: any;
        try { ev = JSON.parse(line); } catch { continue; }
        if (ev?.type !== "message_end" || ev.message?.role !== "assistant") continue;
        const u = ev.message.usage ?? {};
        usage.calls++;
        usage.input += u.input ?? 0;
        usage.output += u.output ?? 0;
        usage.cacheRead += u.cacheRead ?? 0;
        usage.cacheWrite += u.cacheWrite ?? 0;
        usage.costUsd += u.cost?.total ?? 0;
        const text = (ev.message.content ?? []).filter((c: any) => c.type === "text").map((c: any) => c.text).join("\n");
        if (text) finalText = text;
      }
    });
    proc.stderr.on("data", (d: Buffer) => { err = (err + d.toString()).slice(-2000); });
    proc.on("close", (code) => {
      signal?.removeEventListener("abort", onAbort);
      resolve({ exitCode: code, finalText, usage, stderrTail: err });
    });
    proc.on("error", (e) => resolve({ exitCode: -1, finalText: "", usage, stderrTail: String(e) }));
  });
}
