import test from "node:test";
import assert from "node:assert/strict";
import { GEMINI_LOCATORS, GEMINI_RESPONSE } from "../src/ai/gemini/locators.js";
import { ALL_PROVIDERS } from "../src/startup/providers.js";
import { getPollLocators } from "../src/ai/gemini/interaction/prompt/poll/locators.js";
import { extractGeminiResponse } from "../src/ai/gemini/interaction/prompt/extract.js";

test("Gemini startup supports the Lexical and previous composer", () => {
  const selector = ALL_PROVIDERS.find((p) => p.id === "gemini").readySelector;
  assert.equal(selector, GEMINI_LOCATORS.inputBox);
  assert.ok(
    selector.includes('[data-test-id="prompt-input"][contenteditable="true"]'),
  );
  assert.match(selector, /ql-editor/);
});
test("polling and extraction agree on the assistant body and exclude the surrounding toolbar", async () => {
  const body =
    'section[data-test-id="model-response"] [data-model-response-turn-id]';
  const answer = "The answer is [BRIDGE-123456].";
  const page = {
    locator(selector) {
      const current = {
        selector,
        last: () => current,
        first: () => current,
        locator: (s) => page.locator(s),
        isVisible: async () => false,
        innerText: async () => (selector.includes(body) ? answer : ""),
      };
      return current;
    },
  };
  assert.equal(getPollLocators(page).lastResponse.selector, GEMINI_RESPONSE);
  assert.equal(await extractGeminiResponse(page), answer);
  assert.ok(GEMINI_RESPONSE.split(", ").includes("model-response"));
});
