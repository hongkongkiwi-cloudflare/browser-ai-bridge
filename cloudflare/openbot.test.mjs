import { test } from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import fs from "node:fs";
import path from "node:path";
import { openbotServer, reverseCommand } from "./openbot.mjs";
import { approvalQueue } from "./openbot-local.mjs";
import { review } from "./openbot-admin.mjs";
import { makeServer } from "./tools.mjs";
import { command } from "./commands.mjs";
import { route } from "./gateway.mjs";
import { mcp } from "./http.mjs";
import { stateOf } from "../src/browser/authState.js";
import { GENERIC_SPECS } from "../src/ai/generic/specs.js";
import { makeInteraction } from "../src/ai/generic/interaction.js";

const identity = { owner: crypto.randomUUID(), client: "assistant.example" };
const ask = {
  op: "ask_agent",
  ...identity,
  requestId: "once",
  prompt: "<script>test</script>",
  agentId: "a",
};
const origin = "https://dashboard.example";
function setup(t) {
  let now = 0;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "approval-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "queue.json");
  const starts = [];
  const call = async (name, args) => {
    if (name === "list_agents")
      return {
        agents: [
          { id: "a", name: "Research", description: "private", busy: false },
        ],
      };
    if (name === "start_task") {
      starts.push(args);
      return { receipt: "private", state: "running" };
    }
    assert.equal(name, "get_task_result");
    assert.deepEqual(args, { receipt: "private" });
    return { state: "completed", answer: "ok", files: ["private"] };
  };
  const load = () => approvalQueue(file, call, () => now);
  return {
    queue: load(),
    load,
    starts,
    expire: () => {
      now += 3600001;
    },
  };
}
test("approval required, retry-safe, owner-bound, answers only and expiry", async (t) => {
  const { queue, load, starts, expire } = setup(t);
  assert.equal((await queue({ ...ask, agentId: "other" })).status, 403);
  const { taskId, state } = (await queue(ask)).body;
  assert.equal(state, "awaiting_approval");
  assert.equal((await queue(ask)).body.taskId, taskId);
  assert.equal((await queue({ ...ask, prompt: "changed" })).status, 409);
  const page = await review(new Request(origin + "/openbot"), queue);
  assert.match(await page.text(), /&#60;script&#62;/);
  assert.equal(starts.length, 0);
  const approve = { op: "decide", allow: true, taskId };
  const next = load();
  await Promise.all([next(approve), next(approve)]);
  assert.equal(starts.length, 1);
  assert.equal(starts[0].requestId, taskId);
  const read = { op: "get_task_result", taskId, ...identity };
  assert.equal(
    (await next({ ...read, owner: crypto.randomUUID() })).status,
    404,
  );
  assert.deepEqual((await next(read)).body, {
    state: "completed",
    taskId,
    expiresAt: 3600000,
    answer: "ok",
  });
  assert.equal(
    (await next({ ...read, op: "get_task_status" })).body.answer,
    undefined,
  );
  expire();
  assert.equal((await next(read)).status, 404);
});
test("denial is final and only the four public tools are discoverable", async (t) => {
  const { queue, starts } = setup(t);
  const { taskId } = (await queue(ask)).body;
  assert.equal(
    (await queue({ op: "decide", allow: false, taskId })).body.state,
    "denied",
  );
  assert.equal(
    (await queue({ op: "decide", allow: true, taskId })).status,
    409,
  );
  assert.equal(starts.length, 0);
  const rpc = async (method, params) =>
    (
      await mcp(
        new Request("https://example.com/mcp", {
          method: "POST",
          headers: {
            accept: "application/json, text/event-stream",
            "content-type": "application/json",
          },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        }),
        queue,
        (send) => openbotServer(send, identity),
      )
    ).json();
  assert.deepEqual(
    (await rpc("tools/list", {})).result.tools.map((t) => t.name).sort(),
    ["ask_agent", "get_task_result", "get_task_status", "list_agents"],
  );
  assert.ok(
    (
      await rpc("tools/call", {
        name: "decide",
        arguments: { taskId, allow: true },
      })
    ).result.isError,
  );
  assert.equal(
    reverseCommand({ op: "ask", provider: "gemini", prompt: "loop" }),
    null,
  );
  assert.equal(command(ask), null);
  assert.equal(command({ op: "decide", taskId, allow: true }), null);
});
test("dashboard approval requires Access, same origin and strips credentials", async () => {
  const env = {
    ACCESS_AUD: "access",
    OPENBOT_ADMIN: {
      fetch: (r) => {
        assert.equal(r.headers.get("cookie"), "__Host-oauth-consent=ok");
        assert.equal(r.headers.has("authorization"), false);
        return new Response("accepted");
      },
    },
  };
  const run = (aud, from) =>
    route(
      new Request(origin + "/openbot", {
        method: "POST",
        headers: {
          origin: from,
          "content-type": "application/x-www-form-urlencoded",
          cookie: "CF_Authorization=private; __Host-oauth-consent=ok",
          authorization: "secret",
        },
        body: "decision=allow",
      }),
      env,
      assert.fail,
      { aud },
    );
  assert.equal((await run("", origin)).status, 403);
  assert.equal((await run("access", "https://other.example")).status, 403);
  assert.equal((await run("access", origin)).status, 200);
});
test("Meta AI remains distinct, bounded and fails before typing in unsupported regions", async () => {
  const spec = GENERIC_SPECS.meta_ai;
  assert.ok(spec.urlMatch("https://www.meta.ai/"));
  assert.ok(!spec.urlMatch("https://www.meta.ai.example.org/"));
  assert.ok(!spec.urlMatch(GENERIC_SPECS.muse.url));
  assert.equal(
    command({ provider: spec.id, prompt: "a".repeat(spec.maxPromptChars + 1) }),
    null,
  );
  const page = {
    goto: async () => {},
    waitForTimeout: async () => {},
    close: async () => {},
    url: () => spec.url,
    getByRole: (role, { name }) => ({
      first: () => ({
        isVisible: async () =>
          role === "heading" &&
          name.test("Meta AI isn't available yet in your country"),
      }),
    }),
  };
  assert.equal(
    (await stateOf({ newPage: async () => page }, spec)).state,
    "unavailable",
  );
  await assert.rejects(
    makeInteraction(spec).startNewChat(page),
    /unavailable in this country/,
  );
});

test("OpenBot outbound catalog is limited to three text destinations and login checks", async () => {
  const rpc = async (method, params) =>
    (
      await mcp(
        new Request("https://example.com/mcp", {
          method: "POST",
          headers: {
            accept: "application/json, text/event-stream",
            "content-type": "application/json",
          },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        }),
        assert.fail,
        (send) => makeServer(send, { openbot: true }),
      )
    ).json();
  const tools = (await rpc("tools/list", {})).result.tools;
  assert.deepEqual(tools.map((t) => t.name).sort(), [
    "ask_gemini",
    "ask_meta_ai",
    "ask_muse",
    "ask_parallel",
    "check_login",
  ]);
  assert.deepEqual(
    tools.find((t) => t.name === "ask_parallel").inputSchema.properties
      .providers.items.enum,
    ["gemini", "meta_ai", "muse"],
  );
});
