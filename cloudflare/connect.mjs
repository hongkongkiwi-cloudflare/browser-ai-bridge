import WebSocket from "ws";
import process from "node:process";
const url = new URL("/api/ping", process.env.BRIDGE);
if (url.protocol !== "https:" || !process.env.RELAY_TOKEN)
  throw new Error("Set HTTPS BRIDGE and RELAY_TOKEN");
url.protocol = "wss:";
const local = "http://127.0.0.1:3333/api/";
const ping = await fetch(local + "ping", { redirect: "error" });
if (!ping.ok || (await ping.json()).browser !== "connected")
  throw new Error("Start the local browser bridge on port 3333 first.");
const socket = new WebSocket(url, {
  headers: { authorization: "Bearer " + process.env.RELAY_TOKEN },
  maxPayload: 262144,
});
socket.on("open", () =>
  console.log("Relay connected. Press Ctrl+C to disconnect."),
);
socket.on("error", (err) => console.error("Relay error:", err.message));
socket.on("close", () => console.log("Relay disconnected."));
socket.on("message", async (message) => {
  const { id, provider, prompt } = JSON.parse(message.toString());
  if (
    !["gemini", "muse"].includes(provider) ||
    typeof prompt !== "string" ||
    prompt.length > 32000
  )
    return;
  let response;
  try {
    const r = await fetch(local + "ask", {
      method: "POST",
      redirect: "error",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ provider, prompt }),
      signal: AbortSignal.timeout(115000),
    });
    if (r.ok) response = (await r.json()).response;
  } catch {
    console.error("Local request failed");
  }
  if (socket.readyState === WebSocket.OPEN)
    socket.send(JSON.stringify({ id, response }));
});
