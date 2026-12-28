import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { makeServer } from "./tools.mjs";
import { providers, maxBytes } from "./protocol.mjs";

export async function mcp(request, call, createServer = makeServer) {
  if (request.method !== "POST")
    return new Response(null, { status: 405, headers: { allow: "POST" } });
  const server = createServer(call);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
    maxRequestBodySize: maxBytes,
  });
  await server.connect(transport);
  try {
    return await transport.handleRequest(request);
  } finally {
    await server.close();
  }
}
const bad = (message, status = 400) =>
  Response.json(
    { error: { message, type: "invalid_request_error" } },
    { status },
  );
export async function openai(request, path, call) {
  if (path === "/models" && request.method === "GET")
    return Response.json({
      object: "list",
      data: providers.map((id) => ({
        id,
        object: "model",
        created: 0,
        owned_by: "bridge",
      })),
    });
  if (path !== "/chat/completions" || request.method !== "POST")
    return bad("Unsupported endpoint", 404);
  const body = await request.json().catch(() => null);
  if (
    !body ||
    !providers.includes(body.model) ||
    !Array.isArray(body.messages) ||
    !body.messages.length ||
    body.tools?.length ||
    body.n > 1 ||
    !body.messages.every(
      (m) =>
        ["system", "developer", "user", "assistant"].includes(m?.role) &&
        typeof m.content === "string",
    )
  )
    return bad("Choose a provider and use text messages only");
  const prompt =
    body.messages.length === 1
      ? body.messages[0].content
      : body.messages.map((m) => m.role + "\n" + m.content).join("\n\n");
  const id = "chatcmpl-" + crypto.randomUUID(),
    model = body.model,
    created = Math.floor(Date.now() / 1000);
  if (!body.stream) {
    const r = await call({ op: "ask", provider: model, prompt });
    if (r.status >= 400 || typeof r.body.response !== "string")
      return bad(r.body.error || "No answer", r.status >= 400 ? r.status : 502);
    return Response.json({
      id,
      model,
      created,
      object: "chat.completion",
      choices: [
        {
          index: 0,
          message: { role: "assistant", content: r.body.response },
          finish_reason: "stop",
        },
      ],
    });
  }
  const task = await call({
    op: "submit_task",
    key: id,
    provider: model,
    prompt,
  });
  if (task.status >= 400) return bad(task.body.error, task.status);
  let closed = false;
  const stream = new ReadableStream({
    cancel() {
      closed = true;
    },
    async start(controller) {
      const send = (data) => {
        if (!closed)
          controller.enqueue(
            new TextEncoder().encode(
              "data: " +
                (typeof data === "string" ? data : JSON.stringify(data)) +
                "\n\n",
            ),
          );
      };
      const chunk = (delta, finish_reason = null) =>
        send({
          id,
          model,
          created,
          object: "chat.completion.chunk",
          choices: [{ index: 0, delta, finish_reason }],
        });
      let sent = "",
        previous = "";
      try {
        chunk({ role: "assistant" });
        for (let count = 0; !closed; count++) {
          await new Promise((resolve) => setTimeout(resolve, 2000));
          if (closed) return;
          const { status, body: job } = await call({
            op: "get_task_result",
            taskId: id,
          });
          if (status >= 400 || count >= 240)
            throw Error("Read the task result by ID before retrying");
          const done = job.state === "completed";
          if (!done && !["queued", "running"].includes(job.state))
            throw Error("Task " + job.state);
          const text = done ? job.answers[0].response : job.preview || "";
          if (typeof text !== "string") throw Error("No text response");
          if (done && !text.startsWith(sent))
            throw Error(
              "Provider revised the response. Read the final task result by ID",
            );
          const stable = done
            ? text
            : previous && text.startsWith(previous)
              ? previous.slice(0, Math.max(0, previous.lastIndexOf(" ")))
              : "";
          if (stable.startsWith(sent) && stable.length > sent.length) {
            chunk({ content: stable.slice(sent.length) });
            sent = stable;
          }
          previous = text;
          if (done) {
            chunk({}, "stop");
            break;
          }
        }
      } catch (e) {
        send({ error: { message: e.message, taskId: id } });
      } finally {
        if (!closed) {
          send("[DONE]");
          controller.close();
        }
      }
    },
  });
  return new Response(stream, {
    headers: { "content-type": "text/event-stream", "x-task-id": id },
  });
}
