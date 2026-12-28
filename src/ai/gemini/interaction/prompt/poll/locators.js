import { GEMINI_RESPONSE, GEMINI_SNACKBAR } from "#ai/gemini/locators.js";
export function getPollLocators(page) {
  return {
    stopBtn: page
      .locator('button[aria-label*="Stop"], [data-testid="stop-button"]')
      .last(),
    snackbar: page.locator(GEMINI_SNACKBAR).last(),
    lastResponse: page.locator(GEMINI_RESPONSE).last(),
  };
}

export function getDoneSignal(lastResponse) {
  return lastResponse
    .locator(
      'message-actions, .response-actions-container, [aria-label*="Good response"]',
    )
    .first();
}
