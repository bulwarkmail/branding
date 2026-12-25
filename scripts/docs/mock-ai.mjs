// An OpenAI-compatible service with one model and one answer, for the AI
// assistant's pictures. REFUSE=1 in the key ("expired") answers 401.
import http from "node:http";
const ANSWER = "Rachel asks for three things before Thursday:\n\n1. **A written rollback plan** for the Beacon launch.\n2. **One owner** for the monitoring dashboard.\n3. **The soak test numbers**, next to the budget.\n\nThe go/no-go review is on Thursday at 10:00.";
http.createServer((req, res) => {
  let body = "";
  req.on("data", (d) => (body += d));
  req.on("end", () => {
    const json = (code, v) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(v)); };
    if (/expired/.test(req.headers.authorization || "")) return json(401, { error: { message: "Incorrect API key provided.", type: "invalid_request_error", code: "invalid_api_key" } });
    if (req.url.endsWith("/models")) return json(200, { object: "list", data: [{ id: "meridian-small", object: "model", owned_by: "meridian" }] });
    const ask = JSON.parse(body || "{}");
    if (!ask.stream) return json(200, { id: "1", object: "chat.completion", model: ask.model, choices: [{ index: 0, message: { role: "assistant", content: ANSWER }, finish_reason: "stop" }] });
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.write(`data: ${JSON.stringify({ id: "1", object: "chat.completion.chunk", choices: [{ index: 0, delta: { role: "assistant", content: ANSWER }, finish_reason: null }] })}\n\n`);
    res.write(`data: ${JSON.stringify({ id: "1", object: "chat.completion.chunk", choices: [{ index: 0, delta: {}, finish_reason: "stop" }] })}\n\n`);
    res.end("data: [DONE]\n\n");
  });
}).listen(8080);
