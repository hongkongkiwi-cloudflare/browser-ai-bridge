import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

const key = z.string().regex(/^[A-Za-z0-9_-]{1,80}$/);
const receipt = z.object({ taskId: z.string().uuid() });
const methods = {
  list_agents: [
    "List the OpenBot agents available for delegation.",
    z.object({}),
  ],
  ask_agent: [
    "Propose a task for human approval. Use a unique requestId and reuse it on retries. Never delegate a task received from OpenBot.",
    z.object({
      agentId: key,
      requestId: key,
      prompt: z.string().trim().min(1).max(6000),
    }),
  ],
  get_task_status: [
    "Check one of your requests, without reading its answer.",
    receipt,
  ],
  get_task_result: ["Read the result of your approved task.", receipt],
};
const caller = z.object({
  owner: z.string().uuid(),
  client: z.string().max(255),
});
export function reverseCommand(input) {
  if (!input || typeof input !== "object") return null;
  const { op } = input;
  if (op === "pending") return { op };
  if (op === "decide") {
    const parsed = receipt.extend({ allow: z.boolean() }).safeParse(input);
    return parsed.success ? { op, ...parsed.data } : null;
  }
  if (typeof op !== "string" || !Object.hasOwn(methods, op)) return null;
  const parsed = methods[op][1].extend(caller.shape).safeParse(input);
  return parsed.success ? { op, ...parsed.data } : null;
}

export function openbotServer(call, identity) {
  const server = new McpServer({ name: "openbot", version: "1.0.0" });
  for (const [op, [description, schema]] of Object.entries(methods)) {
    server.registerTool(
      op,
      {
        description,
        inputSchema: schema.shape,
        annotations: {
          readOnlyHint: op !== "ask_agent",
          destructiveHint: false,
          openWorldHint: true,
        },
      },
      async (args) => {
        const cmd = reverseCommand({ ...args, ...identity, op });
        if (!cmd) throw Error("Invalid request");
        const { status, body } = await call(cmd);
        return {
          isError: status >= 400,
          content: [{ type: "text", text: JSON.stringify(body) }],
        };
      },
    );
  }
  return server;
}
