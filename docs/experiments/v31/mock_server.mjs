// Mock OpenAI-compatible streaming server for the v3.1 end-to-end test. No real provider, no real keys.
// It replays the provider errors seen in the held-out runs (FAILURES.md F5, F6) by request number,
// and logs which fake key each request carried (Authorization header) and which model it named.
//   SCENARIO=limits : r1 tool call | r2 429 DAILY limit (Gemini text, says "billing") | r3 429 PER-MINUTE
//                     limit (Gemini text, says "billing") | r4, r5 tool calls | r6 text "done"
//   SCENARIO=cap    : every request is a tool call (the call cap must stop the run)
import { createServer } from "node:http";
import { appendFileSync } from "node:fs";

const LOG = process.env.MOCK_LOG ?? "/out/requests.jsonl";
let n = 0;
const DAY = "You exceeded your current quota, please check your plan and billing details. quotaId: GenerateRequestsPerDayPerProjectPerModel-FreeTier";
const MINUTE = "You exceeded your current quota, please check your plan and billing details. quotaId: GenerateRequestsPerMinutePerProjectPerModel-FreeTier";

createServer((req, res) => {
  let body = "";
  req.on("data", (d) => (body += d));
  req.on("end", () => {
    if (req.url === "/reset") { n = 0; res.end("ok"); return; }
    let j = {};
    try { j = JSON.parse(body); } catch {}
    n++;
    const scenario = process.env.SCENARIO ?? "limits";
    const key = String(req.headers.authorization ?? "").replace(/^Bearer\s+/i, "");
    const plan = scenario === "cap" ? "tool" : ({ 1: "tool", 2: "day", 3: "minute", 4: "tool", 5: "tool" })[n] ?? "text";
    appendFileSync(LOG, JSON.stringify({ scenario, req: n, key, model: j.model, reasoning_effort: j.reasoning_effort ?? null, answer: plan }) + "\n");
    if (plan === "day" || plan === "minute") {
      res.writeHead(429, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: { code: 429, message: plan === "day" ? DAY : MINUTE, status: "RESOURCE_EXHAUSTED" } }));
      return;
    }
    res.writeHead(200, { "content-type": "text/event-stream" });
    const send = (o) => res.write(`data: ${JSON.stringify(o)}\n\n`);
    const base = { id: `c${n}`, object: "chat.completion.chunk", created: 0, model: j.model };
    if (plan === "tool") {
      send({ ...base, choices: [{ index: 0, delta: { role: "assistant", tool_calls: [{ index: 0, id: `call_${n}`, type: "function", function: { name: "bash", arguments: JSON.stringify({ command: `echo step ${n}` }) } }] }, finish_reason: null }] });
      send({ ...base, choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }] });
    } else {
      send({ ...base, choices: [{ index: 0, delta: { role: "assistant", content: "done" }, finish_reason: null }] });
      send({ ...base, choices: [{ index: 0, delta: {}, finish_reason: "stop" }] });
    }
    send({ ...base, choices: [], usage: { prompt_tokens: 2000 * n, completion_tokens: 10, prompt_tokens_details: { cached_tokens: n > 1 ? 1500 * (n - 1) : 0 } } });
    res.write("data: [DONE]\n\n");
    res.end();
  });
}).listen(8787, "127.0.0.1", () => console.error("mock on :8787"));
