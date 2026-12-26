import { timingSafeEqual } from "node:crypto";
import { Buffer } from "node:buffer";

function matches(actual, expected) {
  const a = Buffer.from(actual ?? "");
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function route(request, env, forward, access) {
  const url = new URL(request.url);
  const path = url.pathname;
  const api = path.startsWith("/api/");
  if (url.protocol !== "https:") return new Response(null, { status: 403 });
  const origin = request.headers.get("origin");
  if (origin && origin !== url.origin)
    return new Response(null, { status: 403 });
  if (api) {
    if (!env.API_TOKEN || env.API_TOKEN.length < 32)
      return new Response(null, { status: 403 });
    if (
      !matches(request.headers.get("authorization"), "Bearer " + env.API_TOKEN)
    )
      return new Response(null, {
        status: 401,
        headers: { "www-authenticate": "Bearer" },
      });
  } else if (!env.ACCESS_AUD || access?.aud !== env.ACCESS_AUD) {
    // Only the runtime can supply the authenticated Access context. Never
    // accept a caller-provided header or cookie as proof of authentication.
    return new Response("Cloudflare Access required", { status: 403 });
  }
  const method = request.method;
  const headers = new Headers();
  let body;
  if (api) {
    if (path === "/api/ask" && method === "POST") {
      if (!request.headers.get("content-type")?.startsWith("application/json"))
        return new Response(null, { status: 415 });
      const data = await request.json().catch(() => null);
      if (
        !["gemini", "muse"].includes(data?.provider) ||
        typeof data.prompt !== "string" ||
        !data.prompt.trim() ||
        data.prompt.length > 32000
      )
        return new Response(null, { status: 400 });
      body = JSON.stringify({ provider: data.provider, prompt: data.prompt });
      headers.set("content-type", "application/json");
    } else if (path !== "/api/ping" || method !== "GET") {
      return new Response(null, { status: 404 });
    }
  } else if (["/checkpoint", "/forget"].includes(path)) {
    if (method !== "POST" || request.headers.get("x-bridge-admin") !== "1")
      return new Response(null, { status: 403 });
  } else {
    if (method !== "GET") return new Response(null, { status: 405 });
    if (path === "/")
      return Response.redirect(
        url.origin + "/vnc.html?autoconnect=1&resize=scale",
      );
    if (path === "/websockify") {
      if (
        origin !== url.origin ||
        request.headers.get("upgrade")?.toLowerCase() !== "websocket"
      )
        return new Response(null, { status: 403 });
      for (const name of [
        "upgrade",
        "sec-websocket-protocol",
        "sec-websocket-key",
        "sec-websocket-version",
      ])
        if (request.headers.has(name))
          headers.set(name, request.headers.get(name));
    }
  }
  url.search = "";
  const response = await forward(new Request(url, { method, headers, body }));
  if (response.status === 101) return response;
  const result = new Response(response.body, response);
  result.headers.set("cache-control", "no-store");
  result.headers.set("x-frame-options", "DENY");
  return result;
}
