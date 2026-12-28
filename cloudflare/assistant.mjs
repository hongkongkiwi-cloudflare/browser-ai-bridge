import {
  injectGeminiText,
  clickGeminiSend,
} from "../src/ai/gemini/interaction/prompt/input.js";
import { setTimeout as pause } from "node:timers/promises";
const selector = {
  gemini:
    'model-response, section[data-test-id="model-response"] [data-model-response-turn-id]',
  muse: '[data-hatch-assistant-message-body="true"]',
};
export function conversation(provider, url) {
  if (provider === "muse") return "https://muse.ai/";
  if (provider === "gemini")
    return url.match(
      /^https:\/\/gemini\.google\.com\/(?:u\/\d+\/)?app\/[a-zA-Z0-9_-]+(?=[?#]|$)/,
    )?.[0];
}
export async function citations(page, provider) {
  if (!selector[provider]) return [];
  return page
    .locator(selector[provider])
    .last()
    .locator("a[href]")
    .evaluateAll((links) =>
      [
        ...new Set(
          links
            .map((a) => a.href)
            .filter((s) => /^https?:\/\//.test(s) && s.length < 2048),
        ),
      ].slice(0, 40),
    )
    .catch(() => []);
}
export async function watchResponse(page, provider, onText) {
  if (!selector[provider] || !onText) return () => {};
  const blocks = page.locator(selector[provider]),
    count = await blocks.count();
  let reading = false;
  const timer = setInterval(async () => {
    if (reading) return;
    reading = true;
    try {
      if ((await blocks.count()) > count)
        onText(
          (await blocks.last().innerText({ timeout: 800 })).slice(0, 150000),
        );
    } catch {
    } finally {
      reading = false;
    }
  }, 1000);
  return () => clearInterval(timer);
}
const tools = {
  research: /^deep research$/i,
  image: /^create images?$/i,
  video: /^create videos?(?: with veo)?$/i,
};
async function collectMedia(block, kind, hooks) {
  const media = block.locator(kind === "video" ? "video" : "img").last();
  if (!(await media.count())) return false;
  const result = await media
    .evaluate(async (el) => {
      if (el.tagName === "IMG" && el.naturalWidth < 256) return null;
      const url = el.currentSrc || el.src;
      if (!url || !/^(blob:|data:|https:)/.test(url)) return null;
      const response = await fetch(url, {
        redirect: "error",
        signal: AbortSignal.timeout(30000),
      });
      const type = response.headers.get("content-type")?.split(";")[0];
      if (
        !response.ok ||
        ![
          "image/jpeg",
          "image/png",
          "image/webp",
          "video/mp4",
          "video/webm",
        ].includes(type)
      )
        return null;
      const reader = response.body.getReader(),
        chunks = [];
      let size = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > 32 * 1024 * 1024) {
          await reader.cancel();
          throw Error("Media exceeds 32 MiB");
        }
        chunks.push(value);
      }
      return new Promise((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve({ type, data: r.result.split(",")[1] });
        r.onerror = reject;
        r.readAsDataURL(new Blob(chunks));
      });
    })
    .catch(() => null);
  if (!result || !result.type.startsWith(kind + "/")) return false;
  hooks.media(result.type, Buffer.from(result.data, "base64"));
  return true;
}
export async function geminiTool(page, { kind, prompt }, hooks) {
  const { signal } = hooks;
  const blocks = page.locator(selector.gemini),
    baseline = await blocks.count();
  const button = page.getByRole("button", { name: /^tools$/i });
  await button.click({ timeout: 8000 });
  await page
    .getByText(tools[kind], { exact: true })
    .filter({ visible: true })
    .click({ timeout: 8000 });
  signal.throwIfAborted();
  await injectGeminiText(page, prompt);
  signal.throwIfAborted();
  await clickGeminiSend(page);
  const deadline = Date.now() + 30 * 60000;
  let approved = false,
    plan = "",
    last = "",
    changed = Date.now();
  while (Date.now() < deadline) {
    await pause(2000, null, { signal });
    if ((await blocks.count()) <= baseline) continue;
    const block = blocks.last(),
      text = await block.innerText({ timeout: 2000 }).catch(() => "");
    if (kind !== "research") {
      if (await collectMedia(block, kind, hooks))
        return { response: text || "Media ready", artifact: true };
      continue;
    }
    const start = page.getByRole("button", { name: /^start research$/i });
    if (!approved && (await start.isVisible()) && text) {
      plan = text;
      await hooks.approve(plan);
      signal.throwIfAborted();
      if (plan !== (await block.innerText())) throw Error("Plan changed");
      await start.click({ timeout: 5000 });
      approved = true;
      changed = Date.now();
      continue;
    }
    if (!approved || !text || text === plan) continue;
    if (text !== last) {
      last = text;
      changed = Date.now();
      continue;
    }
    if (
      Date.now() - changed > 12000 &&
      !(await page
        .locator('button[aria-label*="Stop"],[role="progressbar"]')
        .first()
        .isVisible()) &&
      (await block.locator("a[href]").count())
    )
      return { response: text };
  }
  throw Error("No verified research or media result");
}
