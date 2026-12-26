import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import http from "node:http";
import process from "node:process";
import {
  limits,
  providers,
  modes,
  types,
  normalize,
  maxBytes,
} from "./protocol.mjs";

const provider = z.enum(providers),
  mode = z.enum(modes).optional(),
  sessionId = z.string().uuid();
const turn = {
  prompt: z.string().min(1).max(150000),
  mode,
  attachment: z
    .object({
      mimeType: z.enum(types),
      data: z
        .string()
        .max(maxBytes)
        .describe("Base64 content, never a local path"),
    })
    .optional(),
};
const choices = z.array(provider).min(1).max(providers.length);
const server = new McpServer({ name: "browser-ai-bridge", version: "1.0.0" });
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
function register(name, description, schema, op, readOnly = false) {
  server.registerTool(
    name,
    {
      description,
      inputSchema: schema,
      annotations: {
        readOnlyHint: readOnly,
        destructiveHint: op === "close",
        openWorldHint: true,
      },
    },
    async (args) => {
      try {
        const { attachment, ...data } = args;
        const r = await call({
          op,
          ...data,
          ...(attachment && { images: [attachment] }),
        });
        if (op === "status") r.body.promptLimits = limits;
        return {
          isError: r.status >= 400,
          content: [{ type: "text", text: JSON.stringify(r.body) }],
        };
      } catch (e) {
        return { isError: true, content: [{ type: "text", text: e.message }] };
      }
    },
  );
}
register(
  "providers",
  "List assistant IDs, prompt limits and bridge status. Connection does not imply sign-in.",
  {},
  "status",
  true,
);
register(
  "check_login",
  "Probe selected provider sign-in states without sending a prompt.",
  { providers: choices },
  "auth",
  true,
);
register(
  "ask",
  "Send one prompt to the specified external assistant. Only use fallback if explicitly requested. One optional attachment.",
  { provider, ...turn, fallback: z.array(provider).optional() },
  "ask",
);
register(
  "ask_parallel",
  "Send the same prompt and optional attachment to each named assistant in parallel.",
  { providers: choices, ...turn },
  "parallel",
);
register(
  "start_session",
  "Create a browser session to continue a conversation. Muse has a shared continuing thread.",
  { provider, mode },
  "create",
);
register(
  "list_sessions",
  "List active bridge sessions, not historical account chats.",
  {},
  "list",
  true,
);
register(
  "continue_session",
  "Send a follow-up in a specific bridge session.",
  { sessionId, ...turn },
  "ask",
);
register(
  "close_session",
  "Close a bridge tab, leaving provider history intact.",
  { sessionId },
  "close",
);
await server.connect(new StdioServerTransport());
