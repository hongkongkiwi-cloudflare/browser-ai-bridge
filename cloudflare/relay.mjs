/* global WebSocketPair */
export class Relay {
  constructor(ctx) {
    this.ctx = ctx;
  }

  async fetch(request) {
    const socket = this.ctx.getWebSockets().find((s) => s.readyState === 1);
    if (request.headers.get("upgrade") === "websocket") {
      if (socket) return new Response("Already paired", { status: 409 });
      const [client, server] = Object.values(new WebSocketPair());
      this.ctx.acceptWebSocket(server);
      return new Response(null, { status: 101, webSocket: client });
    }
    if (request.method === "GET")
      return Response.json({
        status: socket ? "connected" : "offline",
        providers: ["gemini", "muse"],
      });
    if (!socket)
      return Response.json(
        { error: "Start the local bridge relay first." },
        { status: 503 },
      );
    const data = await request.json();
    if (this.pending)
      return Response.json({ error: "Bridge busy" }, { status: 409 });
    const id = crypto.randomUUID();
    return new Promise((resolve) => {
      const finish = (body, status) => {
        clearTimeout(timeout);
        this.pending = null;
        resolve(Response.json(body, { status }));
      };
      const timeout = setTimeout(
        () =>
          finish(
            { error: "Timed out. Check the provider before retrying." },
            504,
          ),
        120000,
      );
      this.pending = { socket, id, finish };
      try {
        socket.send(JSON.stringify({ id, ...data }));
      } catch {
        this.disconnect(socket);
      }
    });
  }

  reply(socket, message) {
    if (
      !this.pending ||
      socket !== this.pending.socket ||
      typeof message !== "string"
    )
      return;
    let data;
    try {
      data = JSON.parse(message);
    } catch {
      return;
    }
    if (data?.id !== this.pending.id) return;
    if (typeof data.response === "string")
      this.pending.finish({ success: true, response: data.response }, 200);
    else
      this.pending.finish(
        { error: "Local assistant failed. Check the local bridge." },
        502,
      );
  }

  disconnect(socket) {
    if (this.pending?.socket === socket)
      this.pending.finish({ error: "Relay disconnected" }, 502);
  }
}
