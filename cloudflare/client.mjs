import WebSocket from "ws";
import { command as parseBrowser } from "./commands.mjs";
import { maxBytes } from "./protocol.mjs";
export function connect({
  bridge,
  token,
  execute,
  onClose,
  parse = parseBrowser,
}) {
  const url = new URL("/api/ping", bridge);
  if (
    url.protocol !== "https:" ||
    !token ||
    token.length < 32 ||
    url.username ||
    url.password
  )
    throw Error("Invalid relay settings");
  url.protocol = "wss:";
  const socket = new WebSocket(url, {
    headers: { authorization: "Bearer " + token },
    maxPayload: maxBytes + 256,
    handshakeTimeout: 20000,
  });
  let alive = true;
  const interval = setInterval(() => {
    if (!alive) return socket.terminate();
    alive = false;
    socket.ping();
  }, 60000);
  socket.on("pong", () => (alive = true));
  socket.on("error", () => console.error("WebSocket failed"));
  socket.on("close", () => {
    clearInterval(interval);
    onClose?.();
  });
  socket.on("message", async (message) => {
    let command;
    try {
      command = JSON.parse(message.toString());
    } catch {
      return;
    }
    if (typeof command?.id !== "string") return;
    const { id } = command;
    if (command.op === "relay_probe") {
      if (socket.readyState === WebSocket.OPEN)
        socket.send(JSON.stringify({ id, status: 200, body: { alive: true } }));
      return;
    }
    let result;
    try {
      const input = parse(command);
      if (!input) throw Error("Unknown command");
      result = await execute(input);
    } catch {
      result = {
        status: 502,
        body: {
          error:
            "Local request failed. Check bridge readiness before retrying.",
        },
      };
    }
    if (socket.readyState !== WebSocket.OPEN) return;
    const reply = JSON.stringify({ id, ...result });
    socket.send(
      Buffer.byteLength(reply) > maxBytes
        ? JSON.stringify({
            id,
            status: 502,
            body: { error: "Response exceeds 8 MiB" },
          })
        : reply,
    );
  });
  return socket;
}

export async function requestLocal(base, path, method, body, nonce) {
  const r = await fetch(base + path, {
    method,
    headers: {
      "content-type": "application/json",
      ...(nonce && { authorization: nonce }),
    },
    body: JSON.stringify(body),
    redirect: "error",
    signal: AbortSignal.timeout(435000),
  });
  return { status: r.status, body: await r.json() };
}
