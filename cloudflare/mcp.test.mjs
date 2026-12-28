import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
test("real stdio MCP transport against simulated bridge", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bai-"));
  const socket = path.join(dir, "m.sock");
  const app = http.createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    res.end(raw);
  });
  await new Promise((r) => app.listen(socket, r));
  const client = new Client({ name: "bridge-test", version: "1" });
  t.after(async () => {
    await client.close();
    app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [fileURLToPath(new URL("./mcp.mjs", import.meta.url))],
      env: { BRIDGE_SOCKET: socket },
    }),
  );
  const tools = await client.listTools();
  assert.equal(tools.tools.length, 24);
  for (const [name, args, op] of [
    ...["gemini", "meta_ai", "muse"].map((p) => [
      "ask_" + p,
      { prompt: "test" },
      "ask",
    ]),
    ["providers", {}, "status"],
    ["connections", {}, "diagnostics"],
    [
      "submit_task",
      { key: "task", provider: "muse", prompt: "demo" },
      "submit_task",
    ],
    ["list_tasks", {}, "list_tasks"],
    ...[
      "get_task_status",
      "get_task_result",
      "cancel_task",
      "forget_task",
      "get_artifact",
    ].map((name) => [name, { taskId: "task" }, name]),
    ...["retry_task", "approve_research"].map((name) => [
      name,
      { taskId: "task", confirm: true },
      name,
    ]),
    ["conversation_history", {}, "history"],
    ["resume_conversation", { sessionId: crypto.randomUUID() }, "resume"],
    [
      "forget_conversation",
      { sessionId: crypto.randomUUID(), confirm: true },
      "forget_conversation",
    ],
    ["check_login", { providers: ["muse"] }, "auth"],
    [
      "ask",
      {
        provider: "gemini",
        prompt: "hello",
        mode: "thinking",
        attachment: { mimeType: "text/plain", data: "YQ==" },
      },
      "ask",
    ],
    [
      "ask_parallel",
      { providers: ["gemini", "muse"], prompt: "hello" },
      "parallel",
    ],
    ["start_session", { provider: "muse" }, "create"],
    ["list_sessions", {}, "list"],
    [
      "continue_session",
      { sessionId: crypto.randomUUID(), prompt: "next" },
      "ask",
    ],
    ["close_session", { sessionId: crypto.randomUUID() }, "close"],
  ]) {
    const result = await client.callTool({ name, arguments: args });
    assert.ok(!result.isError, result.content[0].text);
    const data = JSON.parse(result.content[0].text);
    assert.equal(data.op, op);
    if (name.startsWith("ask_") && op === "ask") {
      assert.equal(data.provider, name.slice(4));
      assert.deepEqual(data.fallback, []);
    }
    if (args.attachment) assert.deepEqual(data.images, [args.attachment]);
  }
});
