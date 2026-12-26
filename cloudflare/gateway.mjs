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

  if (path === "/" && request.method === "GET") return dashboard();
  const headers = new Headers();
  let body;
  if (request.method === "POST" && (path === "/api/ask" || path === "/ask")) {
    if (!api && origin !== url.origin)
      return new Response(null, { status: 403 });
    if (
      request.headers.get("content-type")?.split(";")[0] !== "application/json"
    )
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
  } else if (
    request.method !== "GET" ||
    !["/api/ping", "/status"].includes(path)
  )
    return new Response(null, { status: 404 });
  if (upgrade) headers.set("upgrade", "websocket");
  url.search = "";
  const response = await forward(
    new Request(url, { method: request.method, headers, body }),
  );
  if (response.status === 101) return response;
  const result = new Response(response.body, response);
  result.headers.set("cache-control", "no-store");
  return result;
}
