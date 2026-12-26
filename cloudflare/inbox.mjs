// Only explicit offline submissions are stored here. Never replay a send with an uncertain outcome.
export class Inbox {
  constructor(ctx, send) {
    this.ctx = ctx;
    this.store = ctx.storage;
    this.send = send;
  }
  async list() {
    return this.store.list({ prefix: "pending:" });
  }
  async handle(data, online) {
    const { op, taskId } = data;
    const submit = op === "submit_task";
    if (!submit && !taskId && op !== "list_tasks" && op !== "diagnostics")
      return;
    if (op === "diagnostics" || op === "list_tasks") {
      if (online) return;
      const tasks = [...(await this.list())].map(([, v]) => v.summary);
      return Response.json(
        op === "list_tasks"
          ? { tasks, offline: true }
          : { status: "offline", queued: tasks.length },
      );
    }
    const key = "pending:" + (submit ? data.key : taskId);
    return this.ctx.blockConcurrencyWhile(async () => {
      const entry = await this.store.get(key);
      if (entry) {
        if (
          submit &&
          entry.input &&
          JSON.stringify(entry.input) !== JSON.stringify(data)
        )
          return Response.json({ error: "Key already used" }, { status: 409 });
        if (op === "cancel_task" || op === "forget_task") {
          if (entry.summary.state === "sending")
            return Response.json(
              { error: "Already dispatching" },
              { status: 409 },
            );
          if (op === "cancel_task" && entry.summary.state !== "queued")
            return Response.json(
              { error: "Check the provider before retrying" },
              { status: 409 },
            );
          await this.store.delete(key);
          return Response.json({
            taskId,
            state: op === "cancel_task" ? "cancelled" : "deleted",
          });
        }
        if (submit || ["get_task_status", "get_task_result"].includes(op))
          return Response.json(entry.summary);
        return Response.json(
          { error: "Unavailable for an offline task" },
          { status: 409 },
        );
      }
      if (online || !submit || !data.queueOffline) return;
      if (new TextEncoder().encode(JSON.stringify(data)).length > 60000)
        return Response.json(
          { error: "Offline task exceeds 60 KB" },
          { status: 413 },
        );
      if ((await this.list()).size >= 20)
        return Response.json({ error: "Offline queue full" }, { status: 429 });
      const summary = {
        taskId: data.key,
        kind: data.kind,
        state: "queued",
        offline: true,
        createdAt: Date.now(),
        expiresAt: Date.now() + 3600000,
      };
      await this.store.setAlarm(Date.now() + 60000);
      await this.store.put(key, { input: data, summary });
      return Response.json(summary, { status: 202 });
    });
  }
  async drain(online) {
    if ((await this.list()).size) await this.store.setAlarm(Date.now() + 60000);
    for (const [key] of await this.list()) {
      const entry = await this.ctx.blockConcurrencyWhile(async () => {
        const item = await this.store.get(key);
        if (!item) return;
        if (item.summary.expiresAt <= Date.now()) {
          await this.store.delete(key);
          return;
        }
        if (
          item.summary.state === "sending" &&
          Date.now() - item.sentAt > 480000
        ) {
          await this.store.put(key, {
            summary: { ...item.summary, state: "delivery_unknown" },
          });
          return;
        }
        if (!online || item.summary.state !== "queued") return;
        await this.store.put(key, {
          sentAt: Date.now(),
          summary: { ...item.summary, state: "sending" },
        });
        return item;
      });
      if (!entry) continue;
      try {
        const r = await this.send(entry.input);
        if (r.ok) {
          await this.store.delete(key);
          continue;
        }
      } catch {}
      await this.store.put(key, {
        summary: { ...entry.summary, state: "delivery_unknown" },
      });
    }
    if ((await this.list()).size) await this.store.setAlarm(Date.now() + 60000);
  }
}
