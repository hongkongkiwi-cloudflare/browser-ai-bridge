import process from "node:process";
import { connect, requestLocal } from "./client.mjs";
const local = "http://127.0.0.1:3333/api/";
import { providers, localRequest } from "./protocol.mjs";
const accounts = {};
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
    execute: async (data) => {
      if (data.op === "diagnostics")
        return {
          status: 200,
          body: {
            providers,
            accounts,
            status: "connected",
            browser: "connected",
          },
        };
      if (
        ![
          "ask",
          "parallel",
          "create",
          "close",
          "list",
          "health",
          "auth",
        ].includes(data.op)
      )
        return { status: 501, body: { error: "Requires managed daemon" } };
      const result = await requestLocal(local, ...localRequest(data));
      if (data.op === "auth" && result.body.providers) {
        for (const p of data.providers)
          accounts[p] = {
            state: result.body.providers[p]?.state ?? "unknown",
            checkedAt: Date.now(),
          };
        result.body.providers = Object.fromEntries(
          data.providers.map((p) => [p, accounts[p]]),
        );
      }
      return result;
    },
    onClose: retry,
  });
  socket.on("open", () => {
    delay = 1000;
    console.log("Connected. Ctrl+C to stop.");
  });
}
start();
