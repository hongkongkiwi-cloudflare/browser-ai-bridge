// Dedicated background bridge. Only expose the allowlisted operations via a private Unix socket.
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { randomBytes } from "node:crypto";
import express from "express";
import { chromium } from "patchright-core";
import { browserLaunchOptions } from "./launch.mjs";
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
import { startOpenbot } from "./openbot-local.mjs";
import { connect, requestLocal } from "./client.mjs";
import { localRequest, maxBytes, providers } from "./protocol.mjs";
import { Jobs, save } from "./jobs.mjs";
import { command, capabilities, outcome } from "./commands.mjs";
import {
  conversation,
  citations,
  geminiTool,
  watchResponse,
} from "./assistant.mjs";
import { disabledProviders } from "../src/config/disabled.js";
import { cooldownManager } from "../src/session/CooldownManager.js";
process.umask(0o077);
process.env.BRIDGE_MANAGED_CONTEXT = "1";
const config = JSON.parse(fs.readFileSync(process.env.BRIDGE_CONFIG, "utf8"));
const home = path.dirname(process.env.BRIDGE_CONFIG);
const endpoint = path.join(home, "bridge.sock");
if (!config.profile) throw Error("Missing private browser profile");
const accounts = {};
const historyFile = path.join(home, "conversations.json");
const history = fs.existsSync(historyFile)
  ? JSON.parse(fs.readFileSync(historyFile))
  : {};
function profileBusy() {
  if (startup) return false;
  try {
    fs.lstatSync(path.join(config.profile, "SingletonLock"));
    return true;
  } catch {
    return fs.existsSync(path.join(home, "login-active"));
  }
}
let startup;
async function browser() {
  if (!startup)
    startup = (async () => {
      if (profileBusy()) throw Error("Login in progress");
      const context = await chromium.launchPersistentContext(
        config.profile,
        browserLaunchOptions(config),
      );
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
function remember(session) {
  const url = conversation(session.providerId, session.page.url());
  if (!url) return;
  history[session.id] = {
    provider: session.providerId,
    url,
    updatedAt: Date.now(),
  };
  for (const id of Object.keys(history)
    .sort((a, b) => history[b].updatedAt - history[a].updatedAt)
    .slice(50))
    delete history[id];
  save(historyFile, history);
}
async function run(provider, input, hooks) {
  if (
    disabledProviders().has(provider) ||
    input.prompt.length > capabilities[provider].promptLimit
  )
    return {
      provider,
      answered: false,
      reason: "Provider disabled or prompt too long",
    };
  if (profileBusy())
    return { provider, answered: false, reason: "Login profile busy" };
  await browser();
  hooks.signal.throwIfAborted();
  let id;
  try {
    id = await sessionManager.createSession(provider, input.mode, true);
  } catch (e) {
    return {
      provider,
      answered: false,
      reason:
        e.status === 409
          ? "Existing session busy. Continue or close it first."
          : "Could not open provider session. Check login.",
    };
  }
  const session = sessionManager.getSession(id);
  const close = () => sessionManager.closeSession(id).catch(() => {});
  const abort = () => {
    session?.page.close().catch(() => {});
  };
  hooks.signal.addEventListener("abort", abort, { once: true });
  let stop;
  try {
    hooks.signal.throwIfAborted();
    if (!session) throw Error("Session lost");
    let body;
    if (input.kind === "chat") {
      stop = await watchResponse(session.page, provider, hooks.preview);
      const result = await dispatch(
        ...localRequest({
          sessionId: id,
          prompt: input.prompt,
          images: input.images,
          mode: input.mode,
        }),
      );
      if (result.status >= 400)
        return {
          provider,
          answered: false,
          reason: result.body.error,
          retryAfter: result.body.retryAfter,
          unknown: result.status >= 500,
        };
      body = result.body;
    } else {
      session.locked = true;
      body = await geminiTool(session.page, input, hooks);
    }
    return {
      provider,
      answered: true,
      response: body.response,
      effectiveMode: body.effectiveMode ?? null,
      imageAttached: body.imageAttached,
      warning: body.warning,
      citations: await citations(session.page, provider),
      approvalNeeded:
        provider === "muse" &&
        (await session.page
          .getByRole("button", { name: /^approve$/i })
          .first()
          .isVisible()),
    };
  } finally {
    stop?.();
    hooks.signal.removeEventListener("abort", abort);
    await close();
  }
}
const jobs = new Jobs(path.join(home, "tasks"), run);
async function execute(input) {
  const { op, sessionId } = input;
  const off = disabledProviders();
  const live = sessionManager.listSessions();
  const target = live.find((s) => s.id === sessionId)?.providerId;
  if (op === "diagnostics") {
    const info = Object.fromEntries(
      providers.map((p) => [
        p,
        {
          ...accounts[p],
          disabled: off.has(p),
          retryAfter: cooldownManager.check(p).remainingSeconds || 0,
        },
      ]),
    );
    return {
      status: 200,
      body: {
        status: socket?.readyState === 1 ? "connected" : "offline",
        release: config.release,
        profileBusy: profileBusy(),
        browser: internalState.status,
        accounts: info,
        providers,
        sessions: live.length,
        ...jobs.counts(),
      },
    };
  }
  if (op === "forget_conversation") {
    delete history[sessionId];
    save(historyFile, history);
    return { status: 200, body: { deleted: true } };
  }
  if (op === "history")
    return {
      status: 200,
      body: {
        conversations: Object.entries(history).map(
          ([sessionId, { provider, updatedAt }]) => ({
            sessionId,
            provider,
            updatedAt,
          }),
        ),
      },
    };
  if (op === "resume") {
    const item = Object.hasOwn(history, sessionId) && history[sessionId];
    if (
      !item ||
      off.has(item.provider) ||
      !item.url ||
      conversation(item.provider, item.url) !== item.url
    )
      return { status: 404, body: { error: "Conversation unavailable" } };
    if (target) return { status: 200, body: { sessionId } };
    await browser();
    const id = await sessionManager.createSession(item.provider, null, true);
    try {
      const s = sessionManager.getSession(id);
      await s.page.goto(item.url, { waitUntil: "domcontentloaded" });
      if (
        conversation(item.provider, s.page.url()) !== item.url ||
        new URL(s.page.url()).origin !== new URL(item.url).origin
      )
        throw Error("Conversation unavailable");
      return { status: 200, body: { sessionId: id } };
    } catch {
      await sessionManager.closeSession(id);
      return {
        status: 409,
        body: { error: "Could not reopen saved conversation" },
      };
    }
  }
  if (
    op !== "close" &&
    [
      input.provider,
      target,
      ...(input.providers || []),
      ...(input.fallback || []),
    ].some((p) => off.has(p))
  )
    return { status: 403, body: { error: "Provider disabled" } };
  if (op.includes("task") || op === "approve_research" || op === "get_artifact")
    return jobs.handle(input);
  if (
    op === "close" &&
    target &&
    sessionManager.registry.get(sessionId)?.locked
  )
    return { status: 409, body: { error: "Session busy" } };
  const result = await dispatch(...localRequest(input));
  if (op === "auth" && result.status === 200)
    for (const p of input.providers)
      accounts[p] = {
        state: result.body.providers[p]?.state ?? "unknown",
        checkedAt: Date.now(),
      };
  if (op === "ask" && sessionId && result.status === 200) {
    const s = sessionManager.getSession(sessionId);
    if (s) {
      remember(s);
      result.body.citations = await citations(s.page, s.providerId);
    }
  }
  result.body = outcome(result.body);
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
    const data = command(req.body);
    if (!data) return res.status(400).json({ error: "Invalid command" });
    const result = await execute(data);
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
if (config.openbot) startOpenbot(config.openbot, home);
async function stop() {
  socket?.terminate();
  if (startup) await (await startup.catch(() => null))?.close().catch(() => {});
  process.exit(0);
}
process.once("SIGTERM", stop);
process.once("SIGINT", stop);
