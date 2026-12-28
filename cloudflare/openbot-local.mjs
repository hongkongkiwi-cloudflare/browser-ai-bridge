import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { save } from "./jobs.mjs";
import { reverseCommand } from "./openbot.mjs";
import { connect } from "./client.mjs";

const ok = (body) => ({ status: 200, body });
const fail = (error, status = 409) => ({ status, body: { error } });
const summary = ({ taskId, state, expiresAt }) => ({
  taskId,
  state,
  expiresAt,
});

export function approvalQueue(file, call, now = Date.now) {
  let tasks = fs.existsSync(file)
    ? JSON.parse(fs.readFileSync(file, "utf8"))
    : [];
  const write = () => save(file, tasks);
  function prune() {
    const before = tasks.length;
    tasks = tasks.filter((t) => t.expiresAt > now());
    if (before !== tasks.length) write();
  }
  for (const task of tasks)
    if (task.state === "sending") task.state = "delivery_unknown";
  prune();
  const timer = setInterval(prune, 60000);
  timer.unref();
  return async (input) => {
    prune();
    const cmd = reverseCommand(input);
    if (!cmd) return fail("Invalid command", 400);
    const { op, owner, agentId, requestId, prompt, client } = cmd;
    if (op === "pending")
      return ok({
        tasks: tasks
          .filter((t) => t.state === "awaiting_approval")
          .map(({ taskId, client, agentId, prompt }) => ({
            taskId,
            client,
            agentId,
            prompt,
          })),
      });
    if (op === "list_agents") {
      const { agents } = await call("list_agents", {});
      return ok({
        agents: agents
          .filter((a) => !a.deleting)
          .map(({ id, name, busy }) => ({ id, name, busy })),
      });
    }
    if (op === "ask_agent") {
      const { agents } = await call("list_agents", {});
      if (!agents.some((a) => a.id === agentId && !a.deleting))
        return fail("Agent unavailable", 403);
      const old = tasks.find(
        (t) => t.owner === owner && t.requestId === requestId,
      );
      if (old)
        return old.agentId === agentId && old.prompt === prompt
          ? ok(summary(old))
          : fail("Request ID already used");
      if (
        tasks.length >= 30 ||
        tasks.filter((t) => t.state === "awaiting_approval").length >= 8
      )
        return fail("Approval queue full", 429);
      const task = {
        owner,
        client,
        agentId,
        requestId,
        prompt,
        taskId: crypto.randomUUID(),
        expiresAt: now() + 3600000,
        state: "awaiting_approval",
      };
      tasks.push(task);
      write();
      return ok(summary(task));
    }
    const task = tasks.find((t) => t.taskId === cmd.taskId);
    if (!task) return fail("Request unavailable", 404);
    if (op === "decide") {
      if (task.state !== "awaiting_approval") return fail("Already reviewed");
      task.state = cmd.allow ? "sending" : "denied";
      write();
      if (cmd.allow) {
        try {
          const r = await call("start_task", {
            agentId: task.agentId,
            requestId: task.taskId,
            text:
              "External request approved for a local answer. Do not contact assistants, send messages, or delegate this task.\n\n" +
              task.prompt,
          });
          if (!r?.receipt) throw Error("Missing receipt");
          task.receipt = r.receipt;
          task.state = r.state;
        } catch {
          task.state = "delivery_unknown";
        }
        write();
      }
      return ok(summary(task));
    }
    if (task.owner !== owner) return fail("Request unavailable", 404);
    if (!task.receipt) return ok(summary(task));
    const result = await call("get_task_result", { receipt: task.receipt });
    return ok({
      ...summary(task),
      state: result.state,
      ...(op === "get_task_result" &&
        result.state === "completed" && { answer: result.answer }),
    });
  };
}

export async function openbotCall({ script, grant }, name, args) {
  const client = new Client({ name: "openbot-bridge", version: "1.0.0" });
  try {
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [script, "serve", grant],
        stderr: "ignore",
      }),
    );
    const result = await client.callTool({ name, arguments: args }, undefined, {
      timeout: 30000,
    });
    if (result.isError) throw Error("OpenBot refused request");
    return result.structuredContent ?? JSON.parse(result.content[0].text);
  } finally {
    await client.close();
  }
}

export function startOpenbot(config, home) {
  const execute = approvalQueue(
    path.join(home, "openbot-requests.json"),
    (name, args) => openbotCall(config, name, args),
  );
  let delay = 1000;
  function start() {
    const socket = connect({
      bridge: config.bridge,
      token: config.token,
      parse: reverseCommand,
      execute,
      onClose: () => {
        setTimeout(start, delay);
        delay = Math.min(delay * 2, 60000);
      },
    });
    socket.on("open", () => {
      delay = 1000;
    });
  }
  start();
}
