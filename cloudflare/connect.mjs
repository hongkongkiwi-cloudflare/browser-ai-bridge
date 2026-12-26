import process from "node:process";
import { connect, requestLocal } from "./client.mjs";
const local = "http://127.0.0.1:3333/api/";
let delay = 1000;
function retry() {
  setTimeout(start, delay);
  delay = Math.min(60000, delay * 2);
}
async function start() {
  try {
    const ping = await fetch(local + "ping", {
      redirect: "error",
      signal: AbortSignal.timeout(4000),
    });
    if (!ping.ok || (await ping.json()).browser !== "connected") return retry();
  } catch {
    return retry();
  }
  const socket = connect({
    bridge: process.env.BRIDGE,
    token: process.env.RELAY_TOKEN,
    dispatch: (...args) => requestLocal(local, ...args),
    onClose: retry,
  });
  socket.on("open", () => {
    delay = 1000;
    console.log("Connected. Ctrl+C to stop.");
  });
}
start();
