import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { setImmediate as tick } from "node:timers/promises";
import { Jobs } from "./jobs.mjs";
import { Inbox } from "./inbox.mjs";
import { command, outcome } from "./commands.mjs";
import { route } from "./gateway.mjs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
const input = command({
  op: "submit_task",
  key: "one",
  provider: "gemini",
  prompt: "test",
});
function fixture(t, run) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tasks-"));
  const jobs = new Jobs(dir, run);
  t.after(() => {
    clearInterval(jobs.timer);
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return jobs;
}
test("task commands enforce explicit recipients, quotas and approval", () => {
  for (const extra of [
    { provider: "other" },
    { key: "../bad" },
    { provider: "muse", kind: "research", confirm: true },
    { kind: "video" },
    { synthesizeWith: "muse" },
    { fallback: ["grok"] },
    { kind: "image", confirm: true, images: ["abc"] },
  ])
    assert.equal(command({ ...input, ...extra }), null);
  assert.equal(command({ op: "retry_task", taskId: "one" }), null);
  assert.equal(outcome({ answers: [{ answered: false }] }).success, false);
});
test("durable task key, partial results and retries target only failures", async (t) => {
  const calls = [];
  const j = fixture(t, async (provider) => {
    calls.push(provider);
    return { provider, answered: provider === "gemini" };
  });
  const multi = command({
    ...input,
    provider: undefined,
    providers: ["gemini", "muse"],
  });
  j.handle(multi);
  j.handle(multi);
  assert.equal(j.handle({ ...multi, prompt: "changed" }).status, 409);
  await tick();
  assert.equal(
    j.handle({ op: "get_task_status", taskId: "one" }).body.state,
    "partial",
  );
  assert.equal(
    j.handle({ op: "retry_task", taskId: "one", confirm: true }).status,
    202,
  );
  await tick();
  assert.deepEqual(calls, ["gemini", "muse", "muse"]);
});
test("approval, chunk retrieval, deletion and restart never re-send uncertain work", async (t) => {
  const j = fixture(t, async (p, i, h) => {
    await h.approve("plan");
    h.media("image/png", Buffer.from("file"));
    return { answered: true };
  });
  j.handle({ ...input, kind: "research" });
  await tick();
  const check = (op) =>
    j.handle({ op, taskId: "one", offset: 0, confirm: true }).body;
  assert.equal(check("get_task_result").plan, "plan");
  const restored = new Jobs(j.dir, () => assert.fail());
  clearInterval(restored.timer);
  assert.equal(restored.jobs.get("one").state, "delivery_unknown");
  check("approve_research");
  await tick();
  assert.equal(check("get_artifact").data, "ZmlsZQ==");
  check("forget_task");
  assert.deepEqual(fs.readdirSync(j.dir), []);
});
test("queued cancellation never dispatches and concurrent work serializes by provider", async (t) => {
  let release;
  let count = 0;
  const j = fixture(t, () => {
    count++;
    return new Promise((r) => (release = r));
  });
  j.handle(input);
  j.handle({ ...input, key: "second" });
  await tick();
  assert.equal(count, 1);
  j.handle({ op: "cancel_task", taskId: "second" });
  release({ answered: true });
  await tick();
  assert.equal(count, 1);
  j.jobs.get("one").expiresAt = 0;
  j.prune();
  assert(!j.jobs.has("one"));
});
test("offline storage is opt-in, drains once and never automatically replays a lost acknowledgement", async () => {
  const store = new Map();
  let sent = 0;
  const box = new Inbox(
    {
      blockConcurrencyWhile: (fn) => fn(),
      storage: {
        list: () => store,
        get: (k) => store.get(k),
        put: (k, v) => store.set(k, v),
        delete: (k) => store.delete(k),
        setAlarm: () => {},
      },
    },
    async () => {
      sent++;
      throw Error();
    },
  );
  assert.equal(await box.handle(input, false), undefined);
  const data = { ...input, queueOffline: true };
  await box.handle(data, false);
  await box.handle(data, false);
  assert.equal(store.size, 1);
  await box.drain(true);
  await box.drain(true);
  assert.equal(sent, 1);
  assert.equal(store.get("pending:one").summary.state, "delivery_unknown");
});
const env = { ACCESS_AUD: "app", API_TOKEN: "x".repeat(40) },
  origin = "https://bridge.example";
const api = {
  authorization: "Bearer " + env.API_TOKEN,
  "content-type": "application/json",
};
test("dashboard is connections-only even with valid Access", async () => {
  const send = (path, data) =>
    route(
      new Request(origin + path, {
        method: data ? "POST" : "GET",
        headers: { origin, "content-type": "application/json" },
        body: JSON.stringify(data),
      }),
      env,
      () => assert.fail(),
      { aud: "app" },
    );
  const html = await (await send("/")).text();
  assert.doesNotMatch(html, /<textarea|<form|type="file"|\/ask['"]/);
  assert.equal((await send("/ask", input)).status, 404);
  assert.equal((await send("/connections", input)).status, 403);
  assert.equal(
    (await send("/connections", { op: "get_task_result", taskId: "one" }))
      .status,
    403,
  );
});
test("real Streamable HTTP SDK client uses the same tool catalog and credential gate", async (t) => {
  const url = new URL(origin + "/api/ask?mcp");
  assert.equal((await route(new Request(url), env)).status, 401);
  const client = new Client({ name: "test", version: "1" });
  t.after(() => client.close());
  await client.connect(
    new StreamableHTTPClientTransport(url, {
      requestInit: { headers: { authorization: api.authorization } },
      fetch: (url, options) =>
        route(new Request(url, options), env, () =>
          Response.json({ status: "connected" }),
        ),
    }),
  );
  assert(
    (await client.listTools()).tools.some((x) => x.name === "submit_task"),
  );
  assert.equal(
    (await client.callTool({ name: "providers", arguments: {} })).isError,
    false,
  );
});
test("OpenAI adapter names the destination, rejects tools, preserves user text", async () => {
  const run = (body) =>
    route(
      new Request(origin + "/api/ask/v1/chat/completions", {
        method: "POST",
        headers: api,
        body: JSON.stringify(body),
      }),
      env,
      async (req) => {
        assert.deepEqual(await req.json(), {
          provider: "muse",
          prompt: "test",
          op: "ask",
        });
        return Response.json({ response: "done" });
      },
    );
  const data = { model: "muse", messages: [{ role: "user", content: "test" }] };
  assert.equal(
    (await (await run(data)).json()).choices[0].message.content,
    "done",
  );
  assert.equal((await run({ ...data, tools: [{}] })).status, 400);
});
test("offline diagnostics expose counts without leaking task or response content", async () => {
  const response = await route(
    new Request(origin + "/connections", {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: JSON.stringify({ op: "diagnostics" }),
    }),
    env,
    () =>
      Response.json({
        status: "offline",
        queued: 1,
        private: "hidden",
        tasks: ["hidden"],
      }),
    { aud: "app" },
  );
  assert.deepEqual(await response.json(), { status: "offline", queued: 1 });
});
test("synthesis is sent only to the requested participant after both answers", async (t) => {
  const calls = [];
  const j = fixture(t, async (provider, input) => {
    calls.push([provider, input.prompt]);
    return { provider, answered: true, response: provider + " answer" };
  });
  j.handle(
    command({
      op: "submit_task",
      key: "compare",
      prompt: "test",
      providers: ["gemini", "muse"],
      synthesizeWith: "gemini",
    }),
  );
  await tick();
  assert.equal(calls.length, 3);
  assert.equal(calls[2][0], "gemini");
  assert.match(calls[2][1], /muse answer/);
  assert.equal(j.jobs.get("compare").state, "completed");
});
test("SSE uses task results and a final stop marker", async () => {
  const body = {
    model: "gemini",
    messages: [{ role: "user", content: "test" }],
    stream: true,
  };
  const res = await route(
    new Request(origin + "/api/ask/v1/chat/completions", {
      method: "POST",
      headers: api,
      body: JSON.stringify(body),
    }),
    env,
    async (req) =>
      (await req.json()).op === "submit_task"
        ? Response.json({ state: "queued" })
        : Response.json({
            state: "completed",
            answers: [{ response: "complete" }],
          }),
  );
  const text = await res.text();
  assert.match(text, /"content":"complete"/);
  assert.match(text, /"finish_reason":"stop"/);
  assert.match(text, /data: \[DONE\]/);
});
