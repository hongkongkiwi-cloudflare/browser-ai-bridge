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
test("one prompt at a time, no extra fields or credentials forwarded", async () => {
  let resolve;
  const sent = new Promise((r) => (resolve = r));
  const socket = { readyState: 1, send: resolve };
  const relay = new Relay({ getWebSockets: () => [socket] });
  const send = (req) => {
    assert.equal(req.headers.has("authorization"), false);
    return relay.fetch(req);
  };
  const answer = run("/ask", { ...api, origin }, access, send, {
    ...payload,
    extra: true,
  });
  const { id, ...data } = JSON.parse(await sent);
  assert.deepEqual(data, payload);
  assert.equal((await run("/api/ask", api, null, send, payload)).status, 409);
  relay.reply(socket, JSON.stringify({ id, response: "done" }));
  assert.equal((await (await answer).json()).response, "done");
});
