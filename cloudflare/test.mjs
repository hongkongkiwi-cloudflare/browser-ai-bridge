import test from "node:test";
import assert from "node:assert/strict";
import { route } from "./gateway.mjs";

const env = { API_TOKEN: "A".repeat(40), ACCESS_AUD: "test-app" };
const api = {
  authorization: "Bearer " + env.API_TOKEN,
  "content-type": "application/json",
};
const admin = { authorization: "Basic " + btoa("admin:old-password") };
const access = { aud: env.ACCESS_AUD };
const origin = "https://bridge.example";
function run(
  path,
  headers,
  method = "GET",
  body,
  forward = () => assert.fail("unexpected forward"),
  secrets = env,
  context,
) {
  return route(
    new Request(origin + path, { headers, method, body }),
    secrets,
    forward,
    context,
  );
}
test("unconfigured and unauthenticated requests cannot start a container", async () => {
  for (const path of ["/api/ping", "/vnc.html", "/websockify"]) {
    assert.equal(
      (await run(path, {})).status,
      path.startsWith("/api/") ? 401 : 403,
    );
    assert.equal(
      (await run(path, {}, "GET", undefined, undefined, {})).status,
      403,
    );
  }
});
test("separate roles and cross-origin protection", async () => {
  assert.equal((await run("/api/ping", admin)).status, 401);
  assert.equal((await run("/vnc.html", api)).status, 403);
  assert.equal((await run("/checkpoint", admin, "POST")).status, 403);
  assert.equal(
    (
      await run("/websockify", {
        ...admin,
        upgrade: "websocket",
        origin: "https://other.example",
      })
    ).status,
    403,
  );
  assert.equal((await run("/api/devserver", api)).status, 404);
});
test("accept only Gemini and Muse prompts and strip credentials and extra settings", async () => {
  for (const provider of ["gemini", "muse", "other"]) {
    const body = JSON.stringify({
      provider,
      prompt: "hello",
      projectDir: "/etc",
      images: ["bad"],
    });
    const result = await run(
      "/api/ask?test=1",
      { ...api, "cf-container-target-port": "9222" },
      "POST",
      body,
      async (req) => {
        assert.equal(req.url, origin + "/api/ask");
        assert.deepEqual([...req.headers.keys()], ["content-type"]);
        assert.deepEqual(await req.json(), { provider, prompt: "hello" });
        return new Response("ok");
      },
    );
    assert.equal(result.status, provider === "other" ? 400 : 200);
  }
});
test("same-origin desktop socket and admin checkpoint", async () => {
  const ok = (request) => {
    assert.equal(request.headers.has("authorization"), false);
    return new Response("ok");
  };
  assert.equal(
    (
      await run(
        "/websockify",
        { origin, upgrade: "websocket" },
        "GET",
        undefined,
        ok,
        env,
        access,
      )
    ).status,
    200,
  );
  assert.equal(
    (
      await run(
        "/checkpoint",
        { "x-bridge-admin": "1" },
        "POST",
        undefined,
        ok,
        env,
        access,
      )
    ).status,
    200,
  );
});

import { handleContainer } from "./container.mjs";

test("cold starts restore only explicitly saved profiles and route by path", async () => {
  const starts = [],
    ports = [];
  const container = {
    running: false,
    images: { base: "base-image" },
    start(options) {
      starts.push(options);
      this.running = true;
    },
    snapshotContainer: async () => ({ id: "saved" }),
    setInactivityTimeout(ms) {
      assert.equal(ms, 1200000);
    },
    getTcpPort(port) {
      ports.push(port);
      return { fetch: async () => new Response("ok") };
    },
  };
  const storage = new Map();
  storage.put = storage.set;
  const call = (path) =>
    handleContainer({ container, storage }, new Request(origin + path));
  assert.equal((await call("/checkpoint")).status, 409);
  await call("/vnc.html");
  await call("/checkpoint");
  container.running = false;
  await call("/api/ping");
  await call("/forget");
  container.running = false;
  await call("/api/ping");
  assert.deepEqual(ports, [6080, 8080, 8080]);
  assert.equal(starts[0].image, "base-image");
  assert.deepEqual(starts[1].containerSnapshot, { id: "saved" });
  assert.equal(starts[2].image, "base-image");
});

test("a failed prompt is never sent twice", async () => {
  let attempts = 0;
  const ctx = {
    container: {
      running: true,
      setInactivityTimeout() {},
      getTcpPort() {
        return {
          fetch: async (request) => {
            if (typeof request === "string") return new Response("ready");
            attempts++;
            assert.equal(await request.text(), "prompt");
            throw new Error("connection closed");
          },
        };
      },
    },
  };
  await assert.rejects(
    handleContainer(
      ctx,
      new Request(origin + "/api/ask", { method: "POST", body: "prompt" }),
    ),
    /connection closed/,
  );
  assert.equal(attempts, 1);
});

test("only platform-authenticated dashboard sessions with the configured audience pass", async () => {
  const spoof = {
    ...admin,
    "Cf-Access-Jwt-Assertion": "fake",
    "Cf-Access-Authenticated-User-Email": "operator@example.com",
    cookie: "CF_Authorization=fake",
  };
  for (const identity of [undefined, { aud: "wrong" }])
    assert.equal(
      (
        await run(
          "/vnc.html",
          spoof,
          "GET",
          undefined,
          undefined,
          env,
          identity,
        )
      ).status,
      403,
    );
  const ok = (req) => {
    assert.equal([...req.headers].length, 0);
    return new Response("ok");
  };
  assert.equal(
    (await run("/vnc.html", spoof, "GET", undefined, ok, env, access)).status,
    200,
  );
  assert.equal(
    (await run("/", {}, "GET", undefined, undefined, env, access)).status,
    302,
  );
  assert.equal(
    (await run("/api/ping", {}, "GET", undefined, undefined, env, access))
      .status,
    401,
  );
  assert.equal(
    (await run("/checkpoint", {}, "POST", undefined, undefined, env, access))
      .status,
    403,
  );
  assert.equal(
    (
      await run(
        "/websockify",
        { origin: "https://other.example", upgrade: "websocket" },
        "GET",
        undefined,
        undefined,
        env,
        access,
      )
    ).status,
    403,
  );
});
