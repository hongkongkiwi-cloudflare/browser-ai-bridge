import test from "node:test";
import assert from "node:assert/strict";
import { route } from "./gateway.mjs";
import { Relay } from "./relay.mjs";
const env = {
  API_TOKEN: "a".repeat(40),
  RELAY_TOKEN: "b".repeat(40),
  ACCESS_AUD: "app",
};
const origin = "https://example.com";
const access = { aud: "app" };
const api = {
  authorization: "Bearer " + env.API_TOKEN,
  "content-type": "application/json",
};
const payload = { provider: "gemini", prompt: "hello" };
const run = (
  path,
  headers = {},
  identity,
  forward = () => assert.fail("Unexpected forwarding"),
  data,
) =>
  route(
    new Request(origin + path, {
      headers,
      method: data ? "POST" : "GET",
      body: JSON.stringify(data),
    }),
    env,
    forward,
    identity,
  );
test("dashboard requires Access and no longer serves VNC", async () => {
  assert.equal((await run("/", api)).status, 403);
  assert.equal((await run("/", {}, access)).status, 200);
  assert.equal((await run("/vnc.html", {}, access)).status, 404);
  assert.equal((await run("/api/ping", {}, access)).status, 401);
  assert.equal(
    (await run("/ask", api, access, undefined, payload)).status,
    403,
  );
});
test("relay upgrade requires separate credential", async () => {
  assert.equal(
    (await run("/api/ping", { ...api, upgrade: "websocket" })).status,
    401,
  );
  const response = await run(
    "/api/ping",
    { authorization: "Bearer " + env.RELAY_TOKEN, upgrade: "websocket" },
    null,
    (req) => {
      assert.deepEqual([...req.headers.keys()], ["upgrade"]);
      return new Response("ok");
    },
  );
  assert.equal(response.status, 200);
});
test("offline status and prompt handling", async () => {
  const relay = new Relay({ getWebSockets: () => [] });
  const send = (req) => relay.fetch(req);
  assert.equal(
    (await (await run("/api/ping", api, null, send)).json()).status,
    "offline",
  );
  assert.equal((await run("/api/ask", api, null, send, payload)).status, 503);
  assert.equal(
    (await run("/api/ask", api, null, send, { ...payload, provider: "other" }))
      .status,
    400,
  );
});
test("correlate concurrent replies and strip credentials and unused fields", async () => {
  let resolve;
  const sent = new Promise((r) => (resolve = r));
  const socket = { readyState: 1, send: resolve };
  const relay = new Relay({ getWebSockets: () => [socket] });
  const send = (req) => {
    assert.equal(req.headers.has("authorization"), false);
    return relay.fetch(req);
  };
  const answer = run("/api/ask", { ...api, origin }, access, send, {
    ...payload,
    extra: true,
  });
  const { id, ...data } = JSON.parse(await sent);
  assert.deepEqual(data, { ...payload, op: "ask" });
  const second = new Promise((resolve) => (socket.send = resolve));
  const answer2 = run("/api/ask", api, null, send, payload);
  const id2 = JSON.parse(await second).id;
  assert.notEqual(id, id2);
  relay.reply(
    socket,
    JSON.stringify({ id: id2, status: 200, body: { response: "two" } }),
  );
  assert.equal((await (await answer2).json()).response, "two");
  relay.reply(socket, JSON.stringify({ id, response: "done" }));
  assert.equal((await (await answer).json()).response, "done");
});
import { normalize, localRequest, limits } from "./protocol.mjs";
import { PROVIDER_CONFIG } from "../src/config/providers.js";
test("providers match upstream, sessions and attachments are bounded", () => {
  assert.deepEqual(
    limits,
    Object.fromEntries(
      Object.entries(PROVIDER_CONFIG).map(([id, p]) => [id, p.maxPromptChars]),
    ),
  );
  assert.deepEqual(localRequest({ op: "close", sessionId: "abc" }), [
    "sessions/abc",
    "DELETE",
  ]);
  assert.equal(normalize({ op: "close", sessionId: "../devserver" }), null);
  assert.equal(normalize({ op: "evaluate" }), null);
  assert.equal(normalize({ ...payload, images: ["/etc/passwd"] }), null);
  assert.equal(
    normalize({ ...payload, images: ["data:text/plain;base64,YQ=="] }).images[0]
      .mimeType,
    "text/plain",
  );
  assert.equal(
    localRequest({
      op: "parallel",
      providers: ["gemini", "muse"],
      prompt: "hi",
      mode: "pro",
    })[0],
    "ask-all",
  );
  assert.equal(normalize({ ...payload, sessionId: "s" }), null);
  assert.equal(normalize({ ...payload, mode: "invalid" }), null);
  assert.equal(
    normalize({ ...payload, fallback: ["muse"] }).fallback[0],
    "muse",
  );
});
