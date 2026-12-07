// Calls pi.setModel(mock-b) from one hook, chosen by MIDRUN_HOOK, at a chosen turn,
// and logs what Pi reports. The mock server's log shows which model each request used.
//   MIDRUN_HOOK=turn_start  -> setModel at turn_start of turn 1 (same turn's request?)
//   MIDRUN_HOOK=turn_end    -> setModel at turn_end of turn 0   (next request?)
//   MIDRUN_HOOK=tool        -> setModel while turn 0's tool is executing
//   MIDRUN_HOOK=effort      -> setThinkingLevel("high") at turn_start of turn 1
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { appendFileSync } from "node:fs";

const LOG = process.env.SWITCH_LOG ?? "/tmp/switch-events.jsonl";
const log = (o: object) => appendFileSync(LOG, JSON.stringify({ hook: process.env.MIDRUN_HOOK, ...o }) + "\n");

export default function (pi: ExtensionAPI) {
  const hook = process.env.MIDRUN_HOOK ?? "turn_start";
  const toB = async (ctx: any, where: string, turn: number) => {
    const b = ctx.modelRegistry.find("mock", "mock-b");
    const ok = await pi.setModel(b);
    log({ event: "setModel", where, turn, ok, ctx_model_after: `${ctx.model?.provider}/${ctx.model?.id}` });
  };
  pi.on("turn_start", async (e, ctx) => {
    log({ event: "turn_start", turn: e.turnIndex, ctx_model: `${ctx.model?.provider}/${ctx.model?.id}`, thinking: pi.getThinkingLevel() });
    if (hook === "turn_start" && e.turnIndex === 1) await toB(ctx, "turn_start", e.turnIndex);
    if (hook === "effort" && e.turnIndex === 1) { pi.setThinkingLevel("high"); log({ event: "setThinkingLevel", turn: 1, now: pi.getThinkingLevel() }); }
  });
  pi.on("turn_end", async (e, ctx) => {
    if (hook === "turn_end" && e.turnIndex === 0) await toB(ctx, "turn_end", e.turnIndex);
  });
  let did = false;
  pi.on("tool_execution_start", async (_e, ctx) => {
    if (hook === "tool" && !did) { did = true; await toB(ctx, "tool_execution_start", 0); }
  });
  pi.on("model_select", async (e) => log({ event: "model_select", to: `${e.model.provider}/${e.model.id}`, source: e.source }));
  pi.on("before_provider_request", async (e) => log({ event: "before_provider_request", payload_model: (e.payload as any)?.model }));
  pi.on("message_end", async (e) => {
    const m = e.message as any;
    if (m.role === "assistant") log({ event: "message_end", served: `${m.provider}/${m.model}` });
  });
}
