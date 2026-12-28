// Local integration test for the OAuth library and both Worker entrypoints.
// Stub the two runtime base classes only. No live authorization or provider requests.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as module from "node:module";
import { createHash } from "node:crypto";
import { route } from "./gateway.mjs";
test(
  "OAuth requires owner consent through Access and binds a task-only token to the client",
  { skip: !module.registerHooks },
  async (t) => {
    const hook = module.registerHooks({
      resolve(spec, ctx, next) {
        if (spec !== "cloudflare:workers") return next(spec, ctx);
        return {
          shortCircuit: true,
          url:
            "data:text/javascript," +
            encodeURIComponent(
              "export class DurableObject {} export class WorkerEntrypoint {}",
            ),
        };
      },
    });
    t.after(() => hook.deregister());
    const { default: worker, OpenBotAdmin } =
      await import("./openbot-worker.mjs");
    const kv = new Map();
    const base = "https://connector.example",
      dashboard = "https://dashboard.example",
      redirect = "https://client.example/return";
    const admin = new OpenBotAdmin();
    const env = {
      ACCESS_AUD: "one",
      OPENBOT_ADMIN: admin,
      OPENBOT_ORIGIN: base,
      DASHBOARD_ORIGIN: dashboard,
      OAUTH_KV: {
        async get(key, mode) {
          const r = kv.get(key);
          if (!r) return null;
          return mode === "json" || mode?.type === "json" ? JSON.parse(r) : r;
        },
        async put(k, v) {
          kv.set(k, v);
        },
        async delete(k) {
          kv.delete(k);
        },
        async list({ prefix }) {
          return {
            keys: [...kv.keys()]
              .filter((k) => k.startsWith(prefix))
              .map((name) => ({ name })),
            list_complete: true,
          };
        },
      },
    };
    admin.env = env;
    const send = (path, init) =>
      worker.fetch(new Request(base + path, init), env, { waitUntil() {} });
    const handle = (r) => route(r, env, assert.fail, { aud: "one" });
    assert.equal((await send("/mcp")).status, 401);
    assert.equal((await send("/api/ping")).status, 403);
    const register = await send("/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        client_name: "Example",
        redirect_uris: [redirect],
        token_endpoint_auth_method: "none",
      }),
    });
    const client = await register.json();
    assert.ok(client.client_id, JSON.stringify(client));
    const verifier = "x".repeat(60);
    const auth = await send(
      "/authorize?" +
        new URLSearchParams({
          client_id: client.client_id,
          redirect_uri: redirect,
          scope: "openbot",
          response_type: "code",
          code_challenge_method: "S256",
          code_challenge: createHash("sha256")
            .update(verifier)
            .digest("base64url"),
          state: "example",
          resource: base + "/mcp",
        }),
    );
    const url = auth.headers.get("location");
    assert.ok(url?.startsWith(dashboard + "/openbot/authorize?"));
    const page = await handle(new Request(url));
    const html = await page.text();
    assert.match(html, /client.example/);
    const form = () =>
      new Request(url, {
        method: "POST",
        headers: {
          origin: dashboard,
          cookie: page.headers.get("set-cookie").split(";")[0],
        },
        body: new URLSearchParams({
          handle: html.match(/name="handle" value="([^"]+)"/)[1],
          decision: "allow",
        }),
      });
    const accepted = await handle(form());
    assert.equal(accepted.status, 303);
    assert.equal((await handle(form())).status, 400);
    const code = new URL(accepted.headers.get("location")).searchParams.get(
      "code",
    );
    const token = await send("/token", {
      method: "POST",
      body: new URLSearchParams({
        grant_type: "authorization_code",
        client_id: client.client_id,
        code,
        redirect_uri: redirect,
        code_verifier: verifier,
        resource: base + "/mcp",
      }),
    });
    const data = await token.json();
    assert.ok(data.access_token, data.error_description);
    const rpc = await send("/mcp", {
      method: "POST",
      headers: {
        authorization: "Bearer " + data.access_token,
        accept: "application/json, text/event-stream",
        "content-type": "application/json",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    assert.equal(rpc.status, 200);
    assert.equal((await rpc.json()).result.tools.length, 4);
  },
);
