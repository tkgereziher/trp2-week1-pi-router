// Minimal OpenAI-compatible streaming server. Logs the `model` named by every
// request so we can see exactly when a mid-run setModel() takes effect.
// Request 1..3 of a run answer with a bash tool call; request 4 answers with text.
import { createServer } from "node:http";
import { appendFileSync } from "node:fs";

const LOG = process.env.MOCK_LOG ?? "/tmp/mock-requests.jsonl";
let n = 0;
const CMDS = JSON.parse(process.env.MOCK_CMDS ?? "null");

createServer((req, res) => {
  let body = "";
  req.on("data", (d) => (body += d));
  req.on("end", () => {
    if (req.url === "/reset") { n = 0; res.end("ok"); return; }
    let j = {};
    try { j = JSON.parse(body); } catch {}
    n++;
    const lastRole = j.messages?.at(-1)?.role;
    appendFileSync(LOG, JSON.stringify({ req: n, model: j.model, n_messages: j.messages?.length, last_role: lastRole, reasoning_effort: j.reasoning_effort ?? null }) + "\n");
    res.writeHead(200, { "content-type": "text/event-stream" });
    const send = (o) => res.write(`data: ${JSON.stringify(o)}\n\n`);
    const base = { id: `c${n}`, object: "chat.completion.chunk", created: 0, model: j.model };
    const cmds = CMDS ?? ["echo step 1", "echo step 2", "echo step 3"];
    if (n <= cmds.length) {
      send({ ...base, choices: [{ index: 0, delta: { role: "assistant", tool_calls: [{ index: 0, id: `call_${n}`, type: "function", function: { name: "bash", arguments: JSON.stringify({ command: cmds[n - 1] }) } }] }, finish_reason: null }] });
      send({ ...base, choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }] });
    } else {
      send({ ...base, choices: [{ index: 0, delta: { role: "assistant", content: "done" }, finish_reason: null }] });
      send({ ...base, choices: [{ index: 0, delta: {}, finish_reason: "stop" }] });
    }
    send({ ...base, choices: [], usage: { prompt_tokens: 1000 * n, completion_tokens: 10, prompt_tokens_details: { cached_tokens: 0 } } });
    res.write("data: [DONE]\n\n");
    res.end();
  });
}).listen(8787, "127.0.0.1", () => console.error("mock on :8787"));
