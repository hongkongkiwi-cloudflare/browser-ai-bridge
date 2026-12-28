import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { limits, providers, modes, types, maxBytes } from "./protocol.mjs";
import { capabilities, taskKinds, outcome } from "./commands.mjs";
export function makeServer(call, { openbot = false } = {}) {
  const selected = openbot ? ["gemini", "meta_ai", "muse"] : providers;
  const provider = z.enum(selected),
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
  const choices = z.array(provider).min(1).max(selected.length);
  const server = new McpServer({ name: "browser-ai-bridge", version: "1.0.0" });
  function register(
    name,
    description,
    schema,
    op,
    readOnly = false,
    fixedProvider,
  ) {
    if (
      openbot &&
      !fixedProvider &&
      !["check_login", "ask_parallel"].includes(name)
    )
      return;
    server.registerTool(
      name,
      {
        description,
        inputSchema: schema,
        annotations: {
          readOnlyHint: readOnly,
          destructiveHint: [
            "close",
            "forget_conversation",
            "forget_task",
            "cancel_task",
            "retry_task",
            "approve_research",
            "ask",
            "parallel",
            "submit_task",
          ].includes(op),
          openWorldHint: true,
        },
      },
      async (args) => {
        try {
          const { attachment, ...data } = args;
          const r = await call({
            op,
            ...data,
            ...(fixedProvider && { provider: fixedProvider, fallback: [] }),
            ...(attachment && { images: [attachment] }),
          });
          if (op === "status")
            Object.assign(r.body, { promptLimits: limits, capabilities });
          r.body = outcome(r.body);
          return {
            isError: r.status >= 400 || r.body?.success === false,
            content: [{ type: "text", text: JSON.stringify(r.body) }],
          };
        } catch (e) {
          return {
            isError: true,
            content: [{ type: "text", text: e.message }],
          };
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
    "Send one prompt to the specified external assistant. Muse shares a continuing thread and may take actions. Only use fallback if explicitly requested. One optional attachment.",
    { provider, ...turn, fallback: z.array(provider).optional() },
    "ask",
  );
  for (const [key, label] of Object.entries({
    gemini: "Google Gemini",
    meta_ai: "Meta AI chat (experimental, region dependent)",
    muse: "Meta Muse (one shared thread, may take actions)",
  })) {
    register(
      "ask_" + key,
      "Send text only to " +
        label +
        ". No fallback. Never forward an inbound OpenBot request.",
      { prompt: z.string().trim().min(1).max(limits[key]) },
      "ask",
      false,
      key,
    );
  }
  register(
    "ask_parallel",
    "Send the same prompt and optional attachment to each named assistant in parallel. Never forward an inbound OpenBot request. Muse shares a continuing thread.",
    openbot
      ? { providers: choices, prompt: turn.prompt }
      : { providers: choices, ...turn },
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
  register(
    "list_tasks",
    "List recent task IDs, states and expiry times without prompts or answers.",
    {},
    "list_tasks",
    true,
  );
  const task = { taskId: z.string().regex(/^[\w-]{1,80}$/) };
  register(
    "connections",
    "Check relay, login cache, cooldowns and active counts without opening the browser.",
    {},
    "diagnostics",
    true,
  );
  register(
    "submit_task",
    "Queue a local task. Supply a unique key and exactly one of provider or providers. Stores work and results locally for 1 hour. queueOffline opts into temporary Cloudflare storage. Muse shares history. Synthesis shares all answers with the chosen participant. Gemini research, image and video may consume quota and need explicit confirmation.",
    {
      key: z.string().regex(/^[\w-]{1,80}$/),
      provider: provider.optional(),
      providers: choices.optional(),
      ...turn,
      kind: z.enum(taskKinds).optional(),
      confirm: z.boolean().optional(),
      queueOffline: z.boolean().optional(),
      synthesizeWith: provider.optional(),
    },
    "submit_task",
  );
  for (const [name, description] of Object.entries({
    get_task_status: "Inspect progress and per-provider status.",
    get_task_result:
      "Read completed or partial results, research plan and citations.",
    cancel_task:
      "Cancel waiting work or stop an active local tab. Already sent actions may continue.",
    forget_task: "Delete local task data and artifacts after completion.",
    retry_task:
      "Explicitly repeat failed work with a new ID. Check provider history first. Requires confirmation.",
    approve_research:
      "Start the displayed Gemini research plan only after user approval.",
    get_artifact:
      "Read the next base64 chunk of generated media at a byte offset.",
  })) {
    register(
      name,
      description,
      {
        ...task,
        ...(["approve_research", "retry_task"].includes(name) && {
          confirm: z.literal(true),
        }),
        ...(name === "get_artifact" && {
          offset: z.number().int().nonnegative().optional(),
        }),
      },
      name,
      name.startsWith("get_"),
    );
  }
  register(
    "conversation_history",
    "List locally remembered conversations. No provider-wide history scan.",
    {},
    "history",
    true,
  );
  register(
    "resume_conversation",
    "Reopen a saved Gemini conversation or the shared Muse thread.",
    { sessionId },
    "resume",
  );
  register(
    "forget_conversation",
    "Delete a local conversation bookmark. Provider history stays intact.",
    { sessionId, confirm: z.literal(true) },
    "forget_conversation",
  );
  return server;
}
