import { command } from "./commands.mjs";
import { mcp, openai } from "./http.mjs";
import { maxBytes } from "./protocol.mjs";
import { timingSafeEqual } from "node:crypto";
import { Buffer } from "node:buffer";

function matches(actual, expected) {
  const a = Buffer.from(actual ?? "");
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

import { dashboard } from "./dashboard.mjs";

export async function route(request, env, forward, access) {
  const url = new URL(request.url);
  const path = url.pathname;
  const api = path.startsWith("/api/");
  if (url.protocol !== "https:") return new Response(null, { status: 403 });
  const origin = request.headers.get("origin");
  if (origin && origin !== url.origin)
    return new Response(null, { status: 403 });
  const upgrade = request.headers.get("upgrade")?.toLowerCase() === "websocket";
  if (upgrade && (path !== "/api/ping" || request.method !== "GET" || origin))
    return new Response(null, { status: 403 });
  if (api) {
    const token = upgrade ? env.RELAY_TOKEN : env.API_TOKEN;
    if (!token || token.length < 32) return new Response(null, { status: 403 });
    if (!matches(request.headers.get("authorization"), "Bearer " + token))
      return new Response(null, {
        status: 401,
        headers: { "www-authenticate": "Bearer" },
      });
  } else if (!env.ACCESS_AUD || access?.aud !== env.ACCESS_AUD)
    return new Response(null, { status: 403 });

  if (env.OPENBOT_ADMIN && ["/openbot", "/openbot/authorize"].includes(path)) {
    if (
      !["GET", "POST"].includes(request.method) ||
      (request.method === "POST" && origin !== url.origin)
    )
      return new Response(null, { status: 403 });
    // Keep dashboard session cookies and Access assertions out of the connector.
    const headers = new Headers();
    const cookie = request.headers
      .get("cookie")
      ?.split(/; */)
      .filter((c) => c.startsWith("__Host-oauth-"))
      .join("; ");
    if (cookie) headers.set("cookie", cookie);
    if (origin) headers.set("origin", origin);
    if (request.method === "POST") {
      if (
        request.headers.get("content-type")?.split(";")[0] !==
          "application/x-www-form-urlencoded" ||
        Number(request.headers.get("content-length")) > 16384
      )
        return new Response(null, { status: 400 });
      headers.set("content-type", "application/x-www-form-urlencoded");
    }
    return env.OPENBOT_ADMIN.fetch(
      new Request(request.url, {
        method: request.method,
        headers,
        body: request.body,
        duplex: "half",
        redirect: "manual",
      }),
    );
  }
  if (path === "/" && request.method === "GET")
    return dashboard(!!env.OPENBOT_ADMIN);
  const noCache = (response) => {
    if (response.status === 101) return response;
    const result = new Response(response.body, response);
    result.headers.set("cache-control", "no-store");
    return result;
  };
  const relay = (data) =>
    forward(
      new Request(
        url.origin + (data ? "/api/ask" : "/api/ping"),
        data
          ? {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify(data),
            }
          : { headers: upgrade ? { upgrade: "websocket" } : {} },
      ),
    );
  const call = async (input) => {
    const data = input.op === "status" ? undefined : command(input);
    if (input.op !== "status" && !data)
      return { status: 400, body: { error: "Invalid operation or arguments" } };
    if (
      data &&
      new TextEncoder().encode(JSON.stringify(data)).length > maxBytes
    )
      return { status: 413, body: { error: "Too large" } };
    const r = await relay(data);
    return { status: r.status, body: await r.json() };
  };
  if (request.method === "POST") {
    if (!api && origin !== url.origin)
      return new Response(null, { status: 403 });
    if (
      request.headers.get("content-type")?.split(";")[0] !== "application/json"
    )
      return new Response(null, { status: 415 });
    if (Number(request.headers.get("content-length")) > maxBytes)
      return new Response(null, { status: 413 });
  }
  if (path === "/api/ask" && url.searchParams.has("mcp"))
    return noCache(await mcp(request, call));
  if (path.startsWith("/api/ask/v1/"))
    return noCache(
      await openai(request, path.slice("/api/ask/v1".length), call),
    );
  if (request.method === "GET" && ["/api/ping", "/status"].includes(path))
    return noCache(await relay());
  if (request.method !== "POST" || !["/connections", "/api/ask"].includes(path))
    return new Response(null, { status: 404 });
  const data = command(await request.json().catch(() => null));
  if (!data)
    return Response.json(
      { error: "Invalid operation, prompt, provider, mode or attachment." },
      { status: 400 },
    );
  if (!api && !["diagnostics", "auth"].includes(data.op))
    return new Response(null, { status: 403 });
  if (new TextEncoder().encode(JSON.stringify(data)).length > maxBytes)
    return new Response(null, { status: 413 });
  const result = await relay(data);
  if (!api && data.op === "diagnostics") {
    const {
      status,
      providers,
      accounts,
      browser,
      profileBusy,
      sessions,
      running,
      queued,
    } = await result.json();
    return noCache(
      Response.json(
        {
          status,
          providers,
          accounts,
          browser,
          profileBusy,
          sessions,
          running,
          queued,
        },
        { status: result.status },
      ),
    );
  }
  if (!api && data.op === "auth")
    return noCache(
      Response.json({ success: result.ok }, { status: result.status }),
    );
  return noCache(result);
}
