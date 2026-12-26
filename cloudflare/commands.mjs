import { normalize, providers, limits, modes, types } from "./protocol.mjs";
const id = (v) => typeof v === "string" && /^[a-zA-Z0-9_-]{1,80}$/.test(v);
export const capabilities = Object.fromEntries(
  providers.map((p) => [
    p,
    {
      promptLimit: limits[p],
      sharedThread: p === "muse",
      modes: ["gemini", "copilot"].includes(p)
        ? modes
        : ["chatgpt", "deepseek"].includes(p)
          ? modes.slice(0, 3)
          : p === "grok"
            ? ["auto", "thinking"]
            : [],
      attachment: {
        maxFiles: 1,
        acceptedByBridge: types,
        siteSupport: "unverified",
      },
      tools: p === "gemini" ? ["research", "image", "video"] : [],
    },
  ]),
);
export const taskKinds = ["chat", "research", "image", "video"];
export function command(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const {
    op,
    taskId,
    kind = "chat",
    key,
    synthesizeWith,
    provider,
    sessionId,
    offset = 0,
  } = input;
  if (["diagnostics", "list_tasks", "history"].includes(op)) return { op };
  if (
    [
      "get_task_status",
      "get_task_result",
      "cancel_task",
      "forget_task",
      "retry_task",
      "approve_research",
      "get_artifact",
    ].includes(op)
  ) {
    if (!id(taskId)) return null;
    if (op === "get_artifact")
      return Number.isSafeInteger(offset) && offset >= 0
        ? { op, taskId, offset }
        : null;
    if (
      ["retry_task", "approve_research"].includes(op) &&
      input.confirm !== true
    )
      return null;
    return { op, taskId, ...(input.confirm === true && { confirm: true }) };
  }
  if (op === "forget_conversation" && input.confirm === true && id(sessionId))
    return { op, sessionId, confirm: true };
  if (op === "resume") return id(sessionId) ? { op, sessionId } : null;
  if (op === "submit_task") {
    if (
      !taskKinds.includes(kind) ||
      !id(key) ||
      sessionId !== undefined ||
      input.fallback !== undefined ||
      !!provider === !!input.providers
    )
      return null;
    const turn = normalize({
      ...input,
      op: input.providers ? "parallel" : "ask",
    });
    if (!turn || sessionId || input.fallback) return null;
    if (
      kind !== "chat" &&
      (provider !== "gemini" || turn.images || input.confirm !== true)
    )
      return null;
    if (
      synthesizeWith !== undefined &&
      (!turn.providers?.includes(synthesizeWith) || turn.providers.length < 2)
    )
      return null;
    return {
      ...turn,
      op,
      kind,
      key,
      ...(synthesizeWith && { synthesizeWith }),
      ...(kind !== "chat" && { confirm: true }),
      ...(input.queueOffline === true && { queueOffline: true }),
    };
  }
  try {
    return normalize(input);
  } catch {
    return null;
  }
}
export function outcome(body) {
  if (!Array.isArray(body?.answers)) return body;
  const n = body.answers.filter((a) => a.answered).length;
  return {
    ...body,
    success: n > 0,
    outcome:
      n === 0 ? "failed" : n === body.answers.length ? "completed" : "partial",
  };
}
