// pi-copperline-router: Pi extension entry point.
//
// Level 1 (between calls): on every `turn_start` the router asks the engine for
// advice, lets the policy decide, prices stay-vs-switch, and calls pi.setModel /
// pi.setThinkingLevel. It never rewrites the request: Pi's own context assembly,
// compaction and cache handling are left alone (no before_provider_request edits).
// Level 2 (sub-tasks): the `delegate` tool runs a fresh Pi process on a written spec.
//
// Env: PI_ROUTER_POLICY, PI_ROUTER_ENGINE (rules|logreg), PI_ROUTER_TRACE_DIR,
//      PI_ROUTER_RUN_ID, PI_ROUTER_TASK_ID, PI_ROUTER_OFF=1, PI_ROUTER_LOGREG_WEIGHTS
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { performance } from "node:perf_hooks";
import { actualCostUsd, estimateSwitch } from "./cost.js";
import { decide, errorKind, failoverTarget, loadPolicy, paceDelayMs, pinnedTier, tierIndex, tokenPaceDelayMs, type Policy } from "./policy.js";
import { SignalTracker } from "./signals.js";
import { TraceWriter } from "./trace.js";
import { rulesEngine } from "./engines/rules.js";
import { makeLogRegEngine, type LogRegWeights } from "./engines/logreg.js";
import { renderSpec, runChild, type SubtaskSpec } from "./subtask.js";
import type { CacheState, DecisionEngine, Effort, Prices, Tier } from "./types.js";

const here = dirname(fileURLToPath(import.meta.url));

// Harbor runs write router-runtime.json next to the plugin; real env vars win.
(() => {
  const p = join(here, "router-runtime.json");
  if (!existsSync(p)) return;
  try {
    const rt = JSON.parse(readFileSync(p, "utf8")) as Record<string, string>;
    for (const [k, v] of Object.entries(rt)) if (process.env[k] === undefined) process.env[k] = v;
  } catch { /* a bad runtime file must not stop Pi */ }
})();

function findPolicy(cwd: string): string {
  const candidates = [process.env.PI_ROUTER_POLICY, join(cwd, ".pi", "router-policy.yaml"), join(here, "router-policy.yaml"), join(here, "..", "..", "policy", "router-policy.yaml")];
  for (const c of candidates) if (c && existsSync(c)) return c;
  throw new Error(`router: no policy file found (tried ${candidates.filter(Boolean).join(", ")})`);
}

function pickEngine(): DecisionEngine {
  const name = process.env.PI_ROUTER_ENGINE ?? "rules";
  if (name === "logreg") {
    const wp = process.env.PI_ROUTER_LOGREG_WEIGHTS ?? join(here, "logreg-weights.json");
    const w = existsSync(wp) ? (JSON.parse(readFileSync(wp, "utf8")) as LogRegWeights) : undefined;
    return makeLogRegEngine(w);
  }
  return rulesEngine;
}

const splitModel = (m: string) => {
  const i = m.indexOf("/");
  return { provider: m.slice(0, i), id: m.slice(i + 1) };
};

interface CallRecord {
  model: string;
  tier: string;
  latencyMs: number;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  costUsd: number;
  /** what the provider billed: 0 on a free tier (policy free_tier_providers), else costUsd */
  billedUsd: number;
  /** provider returned an error (stopReason "error"): no work was done */
  failed?: boolean;
}

export default function router(pi: ExtensionAPI) {
  let policy: Policy;
  let engine: DecisionEngine;
  let trace: TraceWriter;
  let enabled = process.env.PI_ROUTER_OFF !== "1";
  let manualPin: string | null = null;
  // Started with routing off (Harbor configs A and B): keep exactly the model and effort Pi was launched with.
  let launchPin: Tier | null = null;
  let taskText = "";
  let currentTier: Tier | null = null;
  let pendingDecision: { id: string; estimate: unknown; decidedModel: string; startedAt: number } | null = null;
  let weAreSwitching = false;
  let firstDecision = true;
  const signals = new SignalTracker();
  const cache: CacheState = { lastCallAt: {}, invalidatedAt: {} };
  const calls: CallRecord[] = [];
  const recent: Array<{ ts: string; turn: number; text: string; rule: string }> = [];
  let spentUsd = 0;
  let lastPrefix = 0;
  let decideMsTotal = 0;
  let subtasksRun = 0;
  let switches = 0;
  // Provider failover (routing on only): consecutive provider errors per model, and models cooling down.
  const errorsInARow: Record<string, number> = {};
  const coolingUntil: Record<string, number> = {};
  let failovers = 0;
  const failoverCfg = () => ({ after: policy.failover?.after_errors ?? 2, cooldownMs: (policy.failover?.cooldown_seconds ?? 300) * 1000 });
  const isFree = (model: string) => (policy.free_tier_providers ?? []).includes(splitModel(model).provider);
  // Request pacing: times of recent requests per model (turn starts and failed attempts Pi retries).
  const sentAt: Record<string, number[]> = {};
  let pacedMsTotal = 0;
  // Input tokens sent per model: [time, tokens]. Every attempt resends the whole prompt.
  const tokensAt: Record<string, Array<[number, number]>> = {};
  async function pace(model: string, turn: number, nextTokens: number): Promise<void> {
    const limit = policy.rate_limits_per_minute?.[model];
    const tlimit = policy.input_tokens_per_minute?.[model];
    const list = (sentAt[model] ??= []);
    const tlist = (tokensAt[model] ??= []);
    const wait = Math.max(paceDelayMs(list, limit, Date.now()), tokenPaceDelayMs(tlist, tlimit, nextTokens, Date.now()));
    if (wait > 0) {
      trace.write("event", { event: "paced", model, wait_ms: Math.round(wait), limit_per_minute: limit, input_tokens_per_minute: tlimit, next_tokens: nextTokens, turn });
      pacedMsTotal += wait;
      await new Promise((r) => setTimeout(r, wait));
    }
    const now = Date.now();
    list.push(now);
    tlist.push([now, nextTokens]);
    while (list.length && now - list[0] > 120_000) list.shift();
    while (tlist.length && now - tlist[0][0] > 120_000) tlist.shift();
  }

  const prices = (ctx: ExtensionContext, model: string): Prices => {
    const { provider, id } = splitModel(model);
    const m = ctx.modelRegistry.find(provider, id) as any;
    const o = policy.price_overrides?.[model] ?? {};
    const ttl = policy.cache_ttl_seconds_override?.[provider] ?? m?.promptCache?.short ?? 0;
    return {
      input: o.input ?? m?.cost?.input ?? 0,
      output: o.output ?? m?.cost?.output ?? 0,
      cacheRead: o.cacheRead ?? m?.cost?.cacheRead ?? 0,
      cacheWrite: o.cacheWrite ?? m?.cost?.cacheWrite ?? 0,
      cacheTtlSec: ttl,
      source: o.input !== undefined ? `policy override: ${o.why ?? ""}` : "pi-1.8.0 model catalog",
    };
  };

  const modelKey = (m: { provider: string; id: string } | undefined) => (m ? `${m.provider}/${m.id}` : "unknown");

  async function apply(ctx: ExtensionContext, tier: Tier): Promise<boolean> {
    const { provider, id } = splitModel(tier.model);
    const model = ctx.modelRegistry.find(provider, id);
    if (!model) {
      trace.write("event", { event: "model_missing", model: tier.model });
      return false;
    }
    weAreSwitching = true;
    try {
      if (modelKey(ctx.model) !== tier.model) {
        const ok = await pi.setModel(model);
        if (!ok) {
          trace.write("event", { event: "no_auth_for_model", model: tier.model });
          return false;
        }
      }
      if (pi.getThinkingLevel() !== tier.effort) pi.setThinkingLevel(tier.effort as any);
    } finally {
      weAreSwitching = false;
    }
    return true;
  }

  function receipt(ctx: ExtensionContext) {
    const ref = policy.pinned.model;
    const pRef = prices(ctx, ref);
    const mix: Record<string, { calls: number; costUsd: number }> = {};
    let inTok = 0, cached = 0, pinnedEst = 0, refEst = 0;
    const pRefModel = prices(ctx, policy.reference_model);
    const failed = calls.filter((c) => c.failed).length;
    for (const c of calls) {
      if (c.failed) continue;
      mix[c.model] ??= { calls: 0, costUsd: 0 };
      mix[c.model].calls++;
      mix[c.model].costUsd += c.costUsd;
      inTok += c.input + c.cacheRead + c.cacheWrite;
      cached += c.cacheRead;
      pinnedEst += actualCostUsd(pRef, c);
      refEst += actualCostUsd(pRefModel, c);
    }
    return {
      calls: calls.length - failed,
      failed_calls: failed,
      switches,
      subtasks: subtasksRun,
      model_mix: mix,
      cost_usd: round(spentUsd),
      reference_cost_usd: round(spentUsd),
      actual_spend_usd: round(calls.reduce((a, c) => a + c.billedUsd, 0)),
      failovers,
      paced_seconds_total: round(pacedMsTotal / 1000),
      cache_hit_rate: inTok ? round(cached / inTok) : 0,
      est_cost_if_pinned_usd: round(pinnedEst),
      est_cost_if_pinned_label: `ESTIMATE: same tokens and cache pattern repriced at ${ref}; a pinned run would take a different path`,
      est_cost_at_reference_usd: round(refEst),
      reference_model: policy.reference_model,
      router_decide_ms_total: round(decideMsTotal),
      engine: `${engine.name}@${engine.version}`,
      policy_version: policy.version,
      routing_enabled: enabled,
    };
  }

  function receiptText(r: ReturnType<typeof receipt>): string {
    const mix = Object.entries(r.model_mix).map(([m, v]) => `${m}: ${v.calls} calls, $${v.costUsd.toFixed(4)}`).join("; ");
    return [
      `Router receipt (${r.engine}, policy ${r.policy_version}${r.routing_enabled ? "" : ", routing OFF"})`,
      `  ${r.calls} model calls${r.failed_calls ? ` (+${r.failed_calls} failed with a provider error, no work done)` : ""}, ${r.switches} switches, ${r.subtasks} sub-tasks`,
      `  model mix: ${mix || "none"}`,
      `  actual spend: $${r.actual_spend_usd.toFixed(4)}   reference cost (list prices): $${r.reference_cost_usd.toFixed(4)}   failovers: ${r.failovers}   cache hit rate: ${(r.cache_hit_rate * 100).toFixed(1)}%`,
      `  pinned to ${policy.pinned.model}: ~$${r.est_cost_if_pinned_usd.toFixed(4)} (estimate)`,
      `  router decision time: ${r.router_decide_ms_total.toFixed(1)} ms total`,
    ].join("\n");
  }

  // ---------------------------------------------------------------- lifecycle
  pi.on("session_start", async (_e, ctx) => {
    policy = loadPolicy(findPolicy(ctx.cwd));
    engine = pickEngine();
    if (!policy.routing_enabled) enabled = false;
    if (process.env.PI_ROUTER_OFF === "1") launchPin = { name: "launch-pinned", model: modelKey(ctx.model), effort: pi.getThinkingLevel() as Effort };
    const runId = process.env.PI_ROUTER_RUN_ID ?? `run-${Date.now()}`;
    trace = new TraceWriter(process.env.PI_ROUTER_TRACE_DIR ?? join(ctx.cwd, ".pi", "router-traces"), runId, process.env.PI_ROUTER_TASK_ID ?? "interactive");
    trace.write("event", {
      event: "plugin_loaded",
      plugin: "pi-copperline-router@0.1.0",
      engine: `${engine.name}@${engine.version}`,
      policy_version: policy.version,
      routing_enabled: enabled,
      start_model: modelKey(ctx.model),
      start_effort: pi.getThinkingLevel(),
      pi_version: process.env.PI_VERSION ?? null,
    });
  });

  // Call cap (PI_ROUTER_MAX_CALLS): counts only calls that returned a model response, so provider
  // errors and Pi's retries never use up the task's budget. Same rule in every configuration.
  const maxCalls = Number(process.env.PI_ROUTER_MAX_CALLS ?? 0) || 0;
  const goodCalls = () => calls.filter((c) => !c.failed && c.latencyMs >= 0).length;

  pi.on("before_agent_start", async (e) => {
    if (e.messageType === "user" && !taskText) taskText = e.prompt;
    if (maxCalls > 0) {
      return { systemPrompt: `${(e as any).systemPrompt}\n\nYou have a hard budget of ${maxCalls} model turns. Complete the task and provide your final answer within that budget.` } as any;
    }
  });

  pi.on("turn_start", async (e, ctx) => {
    const t0 = performance.now();
    const curModel = modelKey(ctx.model);
    currentTier ??= enabled ? policy.tiers.find((t) => t.name === policy.start_tier)! : (launchPin ?? pinnedTier(policy));
    const usage = ctx.getContextUsage();
    const prefix = usage?.tokens ?? lastPrefix;
    const features = signals.features(prefix, spentUsd);
    const advice = enabled && !manualPin ? engine.advise({ features, taskText, tiers: policy.tiers, currentTier: currentTier.name }) : null;
    const avgOut = calls.length ? calls.slice(-5).reduce((a, c) => a + c.output, 0) / Math.min(5, calls.length) : 800;
    const shape = { prefixTokens: lastPrefix || prefix, newInputTokens: Math.max(0, prefix - lastPrefix), outputTokens: avgOut };
    const latencyByTier: Record<string, number | undefined> = {};
    for (const t of policy.tiers) {
      const l = calls.filter((c) => c.tier === t.name).slice(-5).map((c) => c.latencyMs).sort((a, b) => a - b);
      latencyByTier[t.name] = l.length ? l[Math.floor(l.length / 2)] : undefined;
    }
    const now = Date.now();
    const est = (to: Tier) => estimateSwitch(curModel, to.model, prices(ctx, curModel), prices(ctx, to.model), shape, cache, now);

    let d;
    if (!enabled && launchPin) {
      d = { tier: launchPin, rule: "routing_off:launch_model", explanation: `Routing is off for this run; Pi stays on the model it was started with (${launchPin.model}, ${launchPin.effort} effort).`, floorTier: "-", engineTier: null, candidateTier: launchPin.name, switched: false, estimate: null };
    } else if (manualPin) {
      d = { tier: currentTier, rule: "manual_pin", explanation: `An engineer picked ${manualPin} by hand; routing is paused until /route on.`, floorTier: "-", engineTier: null, candidateTier: currentTier.name, switched: false, estimate: null };
    } else {
      d = decide(policy, { currentTier: currentTier.name, features, touchedPaths: signals.touched, advice, routingEnabled: enabled, recentLatencyMs: latencyByTier, estimate: est });
    }
    // A model that just failed over stays out of use until its cooldown ends.
    if (enabled && !manualPin && (coolingUntil[d.tier.model] ?? 0) > now && d.tier.model !== curModel) {
      const keep = policy.tiers.find((t) => t.model === curModel && !((coolingUntil[t.model] ?? 0) > now)) ?? currentTier;
      d = { ...d, tier: keep, rule: "no_switch:provider_cooling", explanation: `${d.tier.model} failed with provider errors and is cooling down until ${new Date(coolingUntil[d.tier.model]).toISOString()}; staying on ${keep.model}.` };
    }
    // The first decision moves Pi from its launch model onto the policy's start tier.
    // That is a placement, not a routing switch: label it so traces don't read "stay" next to a model change.
    if (firstDecision && enabled && !manualPin && d.rule.startsWith("stay") || firstDecision && d.rule.startsWith("no_switch")) {
      d = { ...d, rule: "start_tier", explanation: `Task started on the policy's start tier (${d.tier.name}); ${d.explanation.charAt(0).toLowerCase()}${d.explanation.slice(1)}` };
    }
    firstDecision = false;
    const needApply = !manualPin && (curModel !== d.tier.model || pi.getThinkingLevel() !== d.tier.effort);
    const estimate = d.estimate ?? (needApply ? est(d.tier) : est(currentTier));
    let applied = !needApply;
    if (needApply) applied = await apply(ctx, d.tier);
    const decideMs = performance.now() - t0;
    decideMsTotal += decideMs;
    const changedModel = needApply && applied && curModel !== d.tier.model;
    if (applied && d.tier.name !== currentTier.name) {
      switches++;
      signals.onSwitch();
    }
    if (applied) currentTier = d.tier;

    const id = trace.nextId("d");
    trace.write("decision", {
      decision_id: id,
      level: "call",
      turn: e.turnIndex,
      engine: { name: engine.name, version: engine.version, input: { features, task_text_chars: taskText.length }, output: advice },
      policy: { version: policy.version, rule: d.rule, explanation: d.explanation, floor_tier: d.floorTier, engine_tier: d.engineTier, candidate_tier: d.candidateTier },
      from: { model: curModel, effort: pi.getThinkingLevel() },
      to: { tier: d.tier.name, model: d.tier.model, effort: d.tier.effort },
      switched_model: changedModel,
      applied,
      estimate,
      context_loss: changedModel ? ["thinking blocks of previous model dropped (pi-ai transform-messages)", "provider prompt cache not reusable across models", ...(splitModel(curModel).provider !== splitModel(d.tier.model).provider ? ["tool-call ids renormalised and thought signatures stripped (cross-provider)"] : [])] : [],
      decide_ms: round(decideMs),
    });
    recent.push({ ts: new Date().toISOString(), turn: e.turnIndex, text: d.explanation, rule: d.rule });
    if (recent.length > 50) recent.shift();
    // Next request's input size: the context Pi will send (its own count), else the last prompt seen.
    const nextTokens = ctx.getContextUsage()?.tokens ?? lastPrefix;
    await pace(modelKey(ctx.model), e.turnIndex, nextTokens || lastPrefix);
    pendingDecision = { id, estimate, decidedModel: d.tier.model, startedAt: now };
  });

  pi.on("message_end", async (e, ctx) => {
    const m = e.message as any;
    if (m.role !== "assistant" || !m.usage) return;
    const served = m.provider && m.model ? `${m.provider}/${m.model}` : modelKey(ctx.model);
    const u = m.usage;
    const p = prices(ctx, served);
    // Reference cost: the same tokens at published list prices (policy overrides first, then Pi's catalog).
    // Billed: what the provider charges, which is $0 on a free tier. Pi's own figure is kept for comparison.
    const cost = actualCostUsd(p, u);
    const billed = isFree(served) ? 0 : cost;
    const latency = pendingDecision ? Date.now() - pendingDecision.startedAt : 0;
    spentUsd += cost;
    calls.push({ model: served, tier: currentTier?.name ?? "?", latencyMs: latency, input: u.input ?? 0, output: u.output ?? 0, cacheRead: u.cacheRead ?? 0, cacheWrite: u.cacheWrite ?? 0, costUsd: cost, billedUsd: billed, failed: m.stopReason === "error" });
    if (m.stopReason !== "error") cache.lastCallAt[served] = Date.now();
    lastPrefix = (u.input ?? 0) + (u.cacheRead ?? 0) + (u.cacheWrite ?? 0);
    trace.write("usage", {
      decision_id: pendingDecision?.id ?? null,
      decided_model: pendingDecision?.decidedModel ?? null,
      served_model: served,
      served_matches_decision: pendingDecision ? pendingDecision.decidedModel === served : null,
      usage: { input: u.input, output: u.output, cache_read: u.cacheRead, cache_write: u.cacheWrite, reasoning: u.reasoning, cost_usd: round(cost), reference_cost_usd: round(cost), billed_usd: round(billed), pi_reported_cost_usd: u.cost?.total ?? null, price_source: p.source },
      latency_ms: latency,
      stop_reason: m.stopReason,
      provider_error: m.stopReason === "error" ? String(m.errorMessage ?? "").slice(0, 300) : undefined,
    });
    if (m.stopReason !== "error") {
      errorsInARow[served] = 0;
      return;
    }
    (sentAt[served] ??= []).push(Date.now());
    (tokensAt[served] ??= []).push([Date.now(), lastPrefix]);
    // Pi retries the call itself (3 tries, backoff from 2 s). Switching the model here makes its
    // next try go to the other provider. 413 (request too big) never helps to retry: fail over at once.
    const kind = errorKind(String(m.errorMessage ?? ""));
    errorsInARow[served] = (errorsInARow[served] ?? 0) + 1;
    const { after, cooldownMs } = failoverCfg();
    if (!enabled || manualPin || kind === "other" || (kind !== "413" && errorsInARow[served] < after)) return;
    const cur = currentTier ? tierIndex(policy, currentTier.name) : 0;
    const target = failoverTarget(policy, served, cur, (m2) => (coolingUntil[m2] ?? 0) > Date.now());
    coolingUntil[served] = Date.now() + cooldownMs;
    if (!target) {
      trace.write("event", { event: "failover_unavailable", from_model: served, error_kind: kind, errors_in_a_row: errorsInARow[served] });
      return;
    }
    const ok = await apply(ctx, target);
    trace.write("event", { event: "failover", from_model: served, to_tier: target.name, to_model: target.model, error_kind: kind, errors_in_a_row: errorsInARow[served], cooldown_s: cooldownMs / 1000, applied: ok, why: kind === "413" ? "request too big for this provider; retrying cannot help" : `${errorsInARow[served]} provider errors in a row on ${served}` });
    if (ok) {
      currentTier = target;
      failovers++;
      switches++;
      signals.onSwitch();
    }
  });

  pi.on("tool_execution_start", async (e) => signals.onToolStart(e.toolCallId, e.toolName, e.args));
  pi.on("tool_execution_end", async (e) => signals.onToolEnd(e.toolCallId, e.toolName, e.isError, e.result));
  pi.on("turn_end", async (_e, ctx) => {
    signals.onTurnEnd();
    if (maxCalls > 0 && goodCalls() >= maxCalls) {
      trace.write("event", { event: "call_cap", max_calls: maxCalls, good_calls: goodCalls(), failed_calls: calls.filter((c) => c.failed).length });
      ctx.abort();
    }
  });

  // Compaction rewrites the prefix: every model's cache is gone. This is also a cheap moment to switch.
  pi.on("session_compact", async (e, ctx) => {
    const now = Date.now();
    for (const k of Object.keys(cache.lastCallAt)) cache.invalidatedAt[k] = now;
    lastPrefix = 0;
    trace.write("event", { event: "compaction", reason: e.reason, model: modelKey(ctx.model), note: "treated as cache reset for all models" });
  });

  pi.on("thinking_level_select", async (e, ctx) => {
    const model = modelKey(ctx.model);
    const rule = policy?.effort_change_cache?.[splitModel(model).provider] ?? "none";
    if (rule !== "full" && e.level !== e.previousLevel) cache.invalidatedAt[model] = Date.now();
    trace?.write("event", { event: "effort_change", model, from: e.previousLevel, to: e.level, cache_assumption: rule });
  });

  pi.on("model_select", async (e, ctx) => {
    if (weAreSwitching || e.source === "restore") return;
    manualPin = modelKey(e.model);
    trace.write("event", { event: "manual_model_change", model: manualPin, source: e.source });
    ctx.ui.notify(`Router paused: you chose ${manualPin}. /route on to resume.`, "info");
  });

  pi.on("agent_settled", async (_e, ctx) => {
    const r = receipt(ctx);
    trace.write("event", { event: "receipt", receipt: r });
    const dir = process.env.PI_ROUTER_TRACE_DIR;
    if (dir) {
      try {
        writeFileSync(join(dir, "receipt.json"), JSON.stringify(r, null, 2));
        writeFileSync(join(dir, "receipt.txt"), receiptText(r) + "\n");
      } catch { /* ignore */ }
    }
    if (ctx.hasUI) ctx.ui.notify(receiptText(r), "info");
  });

  // ---------------------------------------------------------------- /route
  pi.registerCommand("route", {
    description: "Explain recent routing decisions. /route off | on | receipt | status",
    handler: async (args, ctx) => {
      const cmd = args.trim().split(/\s+/)[0] || "why";
      if (cmd === "off") {
        enabled = false;
        manualPin = null;
        launchPin = null;
        const pinned = pinnedTier(policy);
        await apply(ctx, pinned);
        currentTier = pinned;
        trace.write("event", { event: "routing_off", pinned: policy.pinned });
        ctx.ui.notify(`Routing OFF. Every call now uses ${policy.pinned.model} (${policy.pinned.effort}).`, "info");
        return;
      }
      if (cmd === "on") {
        enabled = true;
        manualPin = null;
        trace.write("event", { event: "routing_on" });
        ctx.ui.notify("Routing ON.", "info");
        return;
      }
      if (cmd === "receipt") {
        ctx.ui.notify(receiptText(receipt(ctx)), "info");
        return;
      }
      const status = `Routing is ${enabled ? (manualPin ? `paused (manual pin ${manualPin})` : "on") : "off"}; engine ${engine.name}; policy ${policy.version}; now on ${modelKey(ctx.model)} at ${pi.getThinkingLevel()} effort.`;
      const lines = recent.slice(-5).map((r) => `  turn ${r.turn}: ${r.text}`);
      ctx.ui.notify([status, "Latest decisions:", ...(lines.length ? lines : ["  (none yet)"])].join("\n"), "info");
    },
  });

  // ---------------------------------------------------------------- level 2: sub-tasks
  pi.registerTool({
    name: "delegate",
    label: "Delegate sub-task",
    description:
      "Hand a self-contained sub-task (e.g. 'write a regression test for X', 'find where Y is defined') to a fresh agent with a written spec. The child does not see this conversation, so put everything it needs in the spec.",
    parameters: Type.Object({
      goal: Type.String({ description: "What the sub-task must achieve" }),
      context: Type.String({ description: "What you already know: relevant findings, ruled-out causes, conventions" }),
      files: Type.Optional(Type.Array(Type.String(), { description: "Files the child should start from" })),
      constraints: Type.Optional(Type.String()),
      done_when: Type.String({ description: "How the child knows it is done (a check it can run)" }),
    }),
    async execute(_id, params, signal, _onUpdate, ctx) {
      if (!policy.subtasks.enabled || subtasksRun >= policy.subtasks.max_per_task) {
        return { content: [{ type: "text", text: "Sub-tasks are disabled or the per-task limit is reached; do the work in this session." }], details: {} };
      }
      subtasksRun++;
      const spec = params as SubtaskSpec;
      const floor = decide(policy, {
        currentTier: policy.subtasks.default_tier,
        features: signals.features(0, spentUsd),
        touchedPaths: [...(spec.files ?? []), ...signals.touched],
        advice: null,
        routingEnabled: enabled,
        recentLatencyMs: {},
        estimate: () => estimateSwitch("none", "none", prices(ctx, policy.pinned.model), prices(ctx, policy.pinned.model), { prefixTokens: 0, newInputTokens: 0, outputTokens: 0 }, cache, Date.now()),
      });
      const tier = enabled ? floor.tier : pinnedTier(policy);
      const prompt = renderSpec(spec);
      const id = trace.nextId("s");
      trace.write("decision", {
        decision_id: id,
        level: "subtask",
        policy: { version: policy.version, rule: enabled ? `subtask_default${floor.rule.startsWith("floor") ? `+${floor.rule}` : ""}` : "routing_off", explanation: floor.explanation },
        to: { tier: tier.name, model: tier.model, effort: tier.effort },
        spec,
        spec_chars: prompt.length,
        context_given: "Pi system prompt + tools + this spec only; no parent history, thinking or tool output",
        estimate: { prefixTokens: 0, cacheWarmTo: false, note: "fresh context: cache is cold by construction, no switch premium against the parent's cache" },
      });
      const childEnv = { ...process.env, PI_ROUTER_OFF: "1", PI_ROUTER_RUN_ID: `${process.env.PI_ROUTER_RUN_ID ?? "run"}:${id}` };
      const r = await runChild(process.env.PI_BIN ?? "pi", tier.model, tier.effort, prompt, ctx.cwd, childEnv, signal);
      // Reference cost at list price, like every other call (the child's own figure is $0 on a :free model).
      const subRef = actualCostUsd(prices(ctx, tier.model), r.usage);
      spentUsd += subRef;
      const { provider, id: mid } = splitModel(tier.model);
      pi.appendUsage({ kind: "subagent", provider, model: mid, usage: { input: r.usage.input, output: r.usage.output, cacheRead: r.usage.cacheRead, cacheWrite: r.usage.cacheWrite, totalTokens: r.usage.input + r.usage.output + r.usage.cacheRead + r.usage.cacheWrite, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: subRef } } as any, note: id });
      calls.push({ model: tier.model, tier: tier.name, latencyMs: 0, input: r.usage.input, output: r.usage.output, cacheRead: r.usage.cacheRead, cacheWrite: r.usage.cacheWrite, costUsd: subRef, billedUsd: isFree(tier.model) ? 0 : subRef });
      trace.write("usage", { decision_id: id, served_model: tier.model, usage: { input: r.usage.input, output: r.usage.output, cache_read: r.usage.cacheRead, cache_write: r.usage.cacheWrite, cost_usd: round(subRef), reference_cost_usd: round(subRef), billed_usd: isFree(tier.model) ? 0 : round(subRef), child_reported_cost_usd: round(r.usage.costUsd) }, level: "subtask", exit_code: r.exitCode });
      const text = r.exitCode === 0 ? r.finalText || "(child produced no text)" : `Sub-task failed (exit ${r.exitCode}). ${r.stderrTail}`;
      return { content: [{ type: "text", text }], details: { decision_id: id, model: tier.model, usage: r.usage } };
    },
  });
}

function round(x: number): number {
  return Math.round(x * 1e6) / 1e6;
}

export type { Effort };
