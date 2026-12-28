import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import http from "node:http";
import process from "node:process";
import { command as normalize } from "./commands.mjs";
import { maxBytes } from "./protocol.mjs";
import { makeServer } from "./tools.mjs";
async function call(command) {
  const value = command.op === "status" ? command : normalize(command);
  if (!value)
    throw Error("Invalid provider, session, prompt length or attachment");
  const body = JSON.stringify(value);
  if (Buffer.byteLength(body) > maxBytes) throw Error("Request exceeds 8 MiB");
  if (process.env.BRIDGE_SOCKET) {
    return new Promise((resolve, reject) => {
      const req = http.request(
        {
          socketPath: process.env.BRIDGE_SOCKET,
          method: "POST",
          path: "/",
          headers: { "content-type": "application/json" },
          timeout: 450000,
        },
        (r) => {
          let text = "";
          r.setEncoding("utf8");
          r.on("data", (c) => (text += c));
          r.on("error", reject);
          r.on("end", () => {
            try {
              resolve({ status: r.statusCode, body: JSON.parse(text) });
            } catch {
              reject(Error("Invalid bridge response"));
            }
          });
        },
      );
      req.on("timeout", () =>
        req.destroy(Error("Timed out. Check the assistant before retrying.")),
      );
      req.on("error", reject);
      req.end(body);
    });
  }
  const url = new URL(
    command.op === "status" ? "/api/ping" : "/api/ask",
    process.env.BRIDGE,
  );
  if (url.protocol !== "https:" || !process.env.API_TOKEN)
    throw Error("Configure BRIDGE_SOCKET or HTTPS BRIDGE and API_TOKEN");
  const r = await fetch(url, {
    method: command.op === "status" ? "GET" : "POST",
    body: command.op === "status" ? undefined : body,
    headers: {
      authorization: "Bearer " + process.env.API_TOKEN,
      "content-type": "application/json",
    },
    redirect: "error",
    signal: AbortSignal.timeout(450000),
  });
  return { status: r.status, body: await r.json() };
}
await makeServer(call, { openbot: process.env.BRIDGE_OPENBOT === "1" }).connect(
  new StdioServerTransport(),
);
