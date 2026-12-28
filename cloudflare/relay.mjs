import { Inbox } from "./inbox.mjs";
import { providers } from "./protocol.mjs";
/* global WebSocketPair */
export class Relay {
  pending = new Map();
  constructor(ctx, offlineQueue = true) {
    this.ctx = ctx;
    if (ctx.storage && offlineQueue)
      this.inbox = new Inbox(ctx, (data) => this.send(this.socket(), data));
  }

  socket() {
    return this.ctx.getWebSockets().find((s) => s.readyState === 1);
  }
  async fetch(request) {
    const socket = this.ctx.getWebSockets().find((s) => s.readyState === 1);
    if (request.headers.get("upgrade") === "websocket") {
      if (socket) return new Response("Already paired", { status: 409 });
      const [client, server] = Object.values(new WebSocketPair());
      this.ctx.acceptWebSocket(server);
      if (this.inbox)
        this.ctx.waitUntil(this.ctx.storage.setAlarm(Date.now() + 1000));
      return new Response(null, { status: 101, webSocket: client });
    }
    if (request.method === "GET")
      return Response.json({
        status: socket ? "connected" : "offline",
        providers,
      });
    const data = await request.json();
    const stored = await this.inbox?.handle(data, !!socket);
    if (stored) return stored;
    return this.send(socket, data);
  }
  async send(socket, data) {
    if (!socket)
      return Response.json(
        { error: "Start the local bridge relay first." },
        { status: 503 },
      );

    if (this.pending.size >= 13)
      return Response.json({ error: "Bridge busy" }, { status: 409 });
    const id = crypto.randomUUID();
    return new Promise((resolve) => {
      const finish = (body, status) => {
        clearTimeout(timeout);
        this.pending.delete(id);
        resolve(Response.json(body, { status }));
      };
      const timeout = setTimeout(
        () =>
          finish(
            { error: "Timed out. Check the provider before retrying." },
            504,
          ),
        450000,
      );
      this.pending.set(id, { socket, finish });
      try {
        socket.send(JSON.stringify({ id, ...data }));
      } catch {
        this.disconnect(socket);
      }
    });
  }

  reply(socket, message) {
    if (typeof message !== "string") return;
    let data;
    try {
      data = JSON.parse(message);
    } catch {
      return;
    }
    const pending = this.pending.get(data?.id);
    if (!pending || pending.socket !== socket) return;
    if (
      data.body !== undefined &&
      Number.isInteger(data.status) &&
      data.status >= 200 &&
      data.status <= 599 &&
      ![204, 205, 304].includes(data.status)
    )
      pending.finish(data.body, data.status);
    else if (typeof data.response === "string")
      pending.finish({ success: true, response: data.response }, 200);
    else pending.finish({ error: "Local assistant failed" }, 502);
  }
  disconnect(socket) {
    for (const p of this.pending.values())
      if (p.socket === socket) p.finish({ error: "Relay disconnected" }, 502);
  }
}
