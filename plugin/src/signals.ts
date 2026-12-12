// Signals read from the run itself: failed commands, failing tests, repeated edits
// of the same file, and turns without progress. Fed from Pi tool events.
//
// v3.1: "progress" also counts learning something new while the agent is still exploring. Until the
// first successful edit (and at most `explorationTurns` turns), a turn that read a file or ran a new
// command successfully is progress. In policy v3.0.0 every held-out task stepped up at turn 5-6 on
// "turns without progress" while the agent was still reading the code (RESULTS.md, traces/D/).
import type { SessionFeatures } from "./types.js";

const TEST_CMD = /\b(pytest|py\.test|tox|nox|unittest|jest|vitest|mocha|go test|cargo test|npm (run )?test|yarn test|pnpm test|mvn test|gradle test|rspec|phpunit|ctest|make test)\b/;
const EDIT_TOOLS = new Set(["edit", "write", "multi_edit", "apply_patch"]);
const READ_TOOLS = new Set(["read", "read_file", "grep", "find", "ls", "glob", "search"]);
const PATH_KEYS = ["path", "file_path", "filePath", "file", "filename"];

export function extractPaths(toolName: string, args: unknown): string[] {
  const out: string[] = [];
  if (args && typeof args === "object") {
    const a = args as Record<string, unknown>;
    for (const k of PATH_KEYS) if (typeof a[k] === "string") out.push(a[k] as string);
    if (toolName === "bash" && typeof a.command === "string") {
      // crude: tokens that look like paths
      for (const tok of (a.command as string).split(/[\s'"=;|&<>()]+/)) {
        if (/[\w.-]+\/[\w./-]+/.test(tok)) out.push(tok);
      }
    }
  }
  return out;
}

export class SignalTracker {
  private turn = 0;
  private consecutiveFailed = 0;
  private failedTotal = 0;
  private failingTests = 0;
  private passingTests = 0;
  private edits = new Map<string, number>();
  private turnsNoProgress = 0;
  private cleanTurns = 0;
  private turnHadFailure = false;
  private turnHadProgress = false;
  private turnsSinceSwitch = 99;
  private turnHadInfo = false;
  private editedYet = false;
  private seenCommands = new Set<string>();
  private readonly explorationTurns: number;
  readonly touched = new Set<string>();
  private pending = new Map<string, { tool: string; args: unknown }>();

  /** explorationTurns: how many opening turns may count reading as progress (0 = v3.0.0 behaviour). */
  constructor(opts: { explorationTurns?: number } = {}) {
    this.explorationTurns = opts.explorationTurns ?? 0;
  }

  /** Turns completed in this task, counted by the router itself (Pi's turnIndex restarts after a retry). */
  get turnCount(): number {
    return this.turn;
  }

  onToolStart(id: string, tool: string, args: unknown): void {
    this.pending.set(id, { tool, args });
    for (const p of extractPaths(tool, args)) this.touched.add(p);
  }

  onToolEnd(id: string, tool: string, isError: boolean, result: unknown): void {
    const started = this.pending.get(id);
    this.pending.delete(id);
    const args = started?.args as Record<string, unknown> | undefined;
    const failed = isError || exitCodeOf(result) > 0;
    if (tool === "bash") {
      const cmd = typeof args?.command === "string" ? args.command : "";
      if (failed) {
        this.consecutiveFailed++;
        this.failedTotal++;
        this.turnHadFailure = true;
      } else this.consecutiveFailed = 0;
      if (TEST_CMD.test(cmd)) {
        if (failed) this.failingTests++;
        else {
          this.passingTests++;
          this.turnHadProgress = true;
        }
      } else if (!failed && cmd && !this.seenCommands.has(cmd.trim())) this.turnHadInfo = true;
      if (cmd) this.seenCommands.add(cmd.trim());
    } else if (EDIT_TOOLS.has(tool)) {
      if (failed) this.turnHadFailure = true;
      else {
        this.turnHadProgress = true;
        this.editedYet = true;
        for (const p of extractPaths(tool, args)) this.edits.set(p, (this.edits.get(p) ?? 0) + 1);
      }
    } else if (failed) this.turnHadFailure = true;
    else if (READ_TOOLS.has(tool)) this.turnHadInfo = true;
  }

  onTurnEnd(): void {
    const exploring = !this.editedYet && this.turn < this.explorationTurns;
    const progress = this.turnHadProgress || (exploring && this.turnHadInfo);
    this.turn++;
    this.turnsSinceSwitch++;
    this.turnsNoProgress = progress ? 0 : this.turnsNoProgress + 1;
    this.cleanTurns = this.turnHadFailure ? 0 : this.cleanTurns + 1;
    this.turnHadFailure = false;
    this.turnHadProgress = false;
    this.turnHadInfo = false;
  }

  /** After a switch the new model gets a fresh count: signals that caused it are consumed. */
  onSwitch(): void {
    this.turnsSinceSwitch = 0;
    this.consecutiveFailed = 0;
    this.failingTests = 0;
    this.turnsNoProgress = 0;
    this.edits.clear();
  }

  features(prefixTokens: number, spentUsd: number): SessionFeatures {
    return {
      turn: this.turn,
      prefixTokens,
      consecutiveFailedCommands: this.consecutiveFailed,
      failedCommandsTotal: this.failedTotal,
      failingTestRuns: this.failingTests,
      passingTestRuns: this.passingTests,
      maxSameFileEdits: Math.max(0, ...this.edits.values()),
      turnsWithoutProgress: this.turnsNoProgress,
      cleanTurnsInARow: this.cleanTurns,
      filesTouched: this.touched.size,
      spentUsd,
      turnsSinceSwitch: this.turnsSinceSwitch,
    };
  }
}

/** Pi's bash tool reports non-zero exits in its result text/details; be liberal in what we read. */
export function exitCodeOf(result: unknown): number {
  if (!result || typeof result !== "object") return 0;
  const r = result as Record<string, unknown>;
  const d = r.details as Record<string, unknown> | undefined;
  for (const v of [r.exitCode, r.exit_code, d?.exitCode, d?.exit_code]) if (typeof v === "number") return v;
  const text = Array.isArray(r.content)
    ? (r.content as Array<{ text?: string }>).map((c) => c.text ?? "").join("\n")
    : typeof r.content === "string" ? r.content : "";
  const m = /(?:exit(?:ed with)? code|Exit code:?)\s*(\d+)/i.exec(text);
  return m ? Number(m[1]) : 0;
}
