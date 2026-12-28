import { DurableObject, WorkerEntrypoint } from "cloudflare:workers";
import { OAuthProvider, getOAuthApi } from "@cloudflare/workers-oauth-provider";
import { timingSafeEqual } from "node:crypto";
import { Buffer } from "node:buffer";
import { mcp } from "./http.mjs";
import { Relay } from "./relay.mjs";
import { openbotServer, reverseCommand } from "./openbot.mjs";
import { consent, review } from "./openbot-admin.mjs";

export class OpenBotRelay extends DurableObject {
  relay = new Relay(this.ctx, false);
  fetch(request) {
    return this.relay.fetch(request);
  }
  webSocketMessage(socket, message) {
    this.relay.reply(socket, message);
  }
  webSocketClose(socket) {
    if (socket.readyState === 2) socket.close(1000, "Disconnected");
    this.relay.disconnect(socket);
  }
  webSocketError(socket) {
    this.relay.disconnect(socket);
  }
}
const relay = (env) => env.OPENBOT_RELAY.getByName("personal");
const call = (env) => async (input) => {
  const command = reverseCommand(input);
  if (!command)
    return { status: 400, body: { error: "Invalid OpenBot command" } };
  const r = await relay(env).fetch("https://internal/command", {
    method: "POST",
    body: JSON.stringify(command),
  });
  return { status: r.status, body: await r.json() };
};
const forbidden = () => new Response(null, { status: 403 });
function options(env) {
  const base = env.OPENBOT_ORIGIN;
  return {
    apiRoute: "/mcp",
    clientIdMetadataDocumentEnabled: false,
    apiHandler: {
      fetch(request, env, ctx) {
        if (!ctx.props?.owner || new URL(request.url).pathname !== "/mcp")
          return forbidden();
        return mcp(request, call(env), (send) =>
          openbotServer(send, ctx.props),
        );
      },
    },
    defaultHandler: {
      fetch(request) {
        const url = new URL(request.url);
        if (request.method === "GET" && url.pathname === "/authorize")
          return Response.redirect(
            env.DASHBOARD_ORIGIN + "/openbot/authorize" + url.search,
            302,
          );
        return new Response(null, { status: 404 });
      },
    },
    authorizeEndpoint: base + "/authorize",
    tokenEndpoint: base + "/token",
    clientRegistrationEndpoint: base + "/register",
    scopesSupported: ["openbot"],
    requiredScopes: ["openbot"],
    resourceMetadata: { resource: base + "/mcp", resource_name: "OpenBot" },
  };
}

// Only the dashboard service binding can reach this named entrypoint.
export class OpenBotAdmin extends WorkerEntrypoint {
  async fetch(request) {
    const url = new URL(request.url);
    if (
      url.origin !== this.env.DASHBOARD_ORIGIN ||
      !["GET", "POST"].includes(request.method) ||
      (request.method === "POST" &&
        request.headers.get("origin") !== url.origin)
    )
      return forbidden();
    if (url.pathname === "/openbot") return review(request, call(this.env));
    if (url.pathname !== "/openbot/authorize") return forbidden();
    try {
      return await consent(
        request,
        getOAuthApi(options(this.env), this.env),
        this.env.OPENBOT_ORIGIN,
      );
    } catch {
      return new Response(
        "Authorization unavailable. Restart the connection from your assistant.",
        { status: 400 },
      );
    }
  }
}

export default {
  fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.origin !== env.OPENBOT_ORIGIN) return forbidden();
    if (url.pathname === "/api/ping") {
      const key = Buffer.from(request.headers.get("authorization") ?? "");
      const expected = Buffer.from("Bearer " + env.RELAY_TOKEN);
      if (
        !env.RELAY_TOKEN ||
        env.RELAY_TOKEN.length < 32 ||
        key.length !== expected.length ||
        !timingSafeEqual(key, expected) ||
        request.method !== "GET" ||
        request.headers.has("origin") ||
        request.headers.get("upgrade")?.toLowerCase() !== "websocket"
      )
        return forbidden();
      return relay(env).fetch("https://internal/connect", {
        headers: { upgrade: "websocket" },
      });
    }
    if (request.headers.has("upgrade")) return forbidden();
    return new OAuthProvider(options(env)).fetch(request, env, ctx);
  },
};
