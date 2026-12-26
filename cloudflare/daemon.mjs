// Dedicated background bridge. Only expose the allowlisted operations via a private Unix socket.
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { randomBytes } from "node:crypto";
import express from "express";
import { chromium } from "patchright-core";
import {
  BrowserState,
  setBrowserState,
  internalState,
} from "../src/browser/state.js";
import { sessionPool } from "../src/session/Pool.js";
import { sessionManager } from "../src/session/index.js";
import { startTabJanitor } from "../src/session/TabJanitor.js";
import { setupState } from "../src/setup/state.js";
import ask from "../src/routes/ask.js";
import parallel from "../src/routes/ask-all.js";
import sessions from "../src/routes/sessions.js";
import auth from "../src/routes/auth.js";
import health from "../src/routes/health.js";
import { connect, requestLocal } from "./client.mjs";
import { localRequest, maxBytes, providers } from "./protocol.mjs";
process.umask(0o077);
process.env.BRIDGE_MANAGED_CONTEXT = "1";
const config = JSON.parse(fs.readFileSync(process.env.BRIDGE_CONFIG, "utf8"));
const home = path.dirname(process.env.BRIDGE_CONFIG);
const endpoint = path.join(home, "bridge.sock");
if (!config.profile || !config.executablePath)
  throw Error("Missing private browser settings");
let startup;
async function browser() {
  if (!startup)
    startup = (async () => {
      if (fs.existsSync(path.join(home, "login-active")))
        throw Error("Login in progress");
      const context = await chromium.launchPersistentContext(config.profile, {
        executablePath: config.executablePath,
        headless: true,
        chromiumSandbox: true,
      });
      const b = context.browser();
      if (!b?.isConnected()) throw Error("Browser unavailable");
      context.on("close", () => process.exit(1));
      setBrowserState(BrowserState.CONNECTED, b, context);
      internalState.connectionPromise = Promise.resolve({
        browser: b,
        context,
      });
      setupState.setReady();
      await sessionPool.initializePool();
      startTabJanitor({
        manager: sessionManager,
        pool: sessionPool,
        getContext: async () => ({ context }),
      });
      return context;
    })().catch((err) => {
      startup = undefined;
      throw err;
    });
  return startup;
}
const nonce = randomBytes(32).toString("hex");
const app = express();
app.use((req, res, next) =>
  req.headers.authorization === nonce ? next() : res.sendStatus(403),
);
app.use(express.json({ limit: "9mb" }));
for (const [name, route] of Object.entries({
  ask,
  "ask-all": parallel,
  sessions,
  auth,
  ping: health,
}))
  app.use("/" + name, route);
const server = app.listen(0, "127.0.0.1");
await new Promise((resolve) => server.once("listening", resolve));
const base = "http://127.0.0.1:" + server.address().port + "/";
async function dispatch(route, method, body) {
  if (route !== "sessions" || method !== "GET") await browser();
  const result = await requestLocal(base, route, method, body, nonce);
  if (route.startsWith("auth?") && result.body.providers) {
    for (const [key, value] of Object.entries(result.body.providers))
      result.body.providers[key] = { state: value.state };
  }
  return result;
}
const ipc = express();
ipc.use(express.json({ limit: maxBytes }));
ipc.post("/", async (req, res) => {
  try {
    if (req.body?.op === "status")
      return res.json({
        providers,
        status: socket?.readyState === 1 ? "connected" : "offline",
        browser: internalState.status,
      });
    const result = await dispatch(...localRequest(req.body));
    res.status(result.status).json(result.body);
  } catch {
    res.status(503).json({
      error:
        "Local browser unavailable or command invalid. Check whether the login profile is busy.",
    });
  }
});
if (fs.existsSync(endpoint)) {
  if (!fs.lstatSync(endpoint).isSocket())
    throw Error("Unexpected file at socket path");
  fs.unlinkSync(endpoint);
}
ipc.listen(endpoint);
let delay = 1000,
  socket;
function start() {
  socket = connect({
    bridge: config.bridge,
    token: config.RELAY_TOKEN,
    dispatch,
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
async function stop() {
  socket?.terminate();
  if (startup) await (await startup.catch(() => null))?.close().catch(() => {});
  process.exit(0);
}
process.once("SIGTERM", stop);
process.once("SIGINT", stop);
