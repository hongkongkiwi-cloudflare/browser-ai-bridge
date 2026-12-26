// --- FILE START ---
// Relative Path: src/browser/launcher/args.js
import process from "node:process";

export function getChromeArgs(port, userDataDir) {
  // Keep the raw CDP launcher close to Patchright's own defaults. Patchright
  // adds AutomationControlled and drops extension/component flags; this path
  // launches Chrome itself, so add that stealth flag and keep the keychain
  // flags that encrypt an existing bridge profile's cookies. Let Chrome use
  // its normal extensions, network, sandbox and component-update defaults.
  const args = [
    `--remote-debugging-port=${port}`,
    `--remote-debugging-address=127.0.0.1`,
    `--user-data-dir=${userDataDir}`,
    `--remote-allow-origins=*`,
    `--no-first-run`,
    `--no-default-browser-check`,
    `--password-store=basic`,
    `--use-mock-keychain`,
    `--disable-blink-features=AutomationControlled`,
  ];

  const headlessMode = process.env.HEADLESS;
  if (process.env.CI === "true" || headlessMode === "true") {
    args.push("--headless=new");
  } else if (headlessMode === "offscreen") {
    // Offscreen mode: visible Chrome, but window positioned off-screen.
    // Use this when --headless=new triggers anti-bot prompts (Google account
    // chooser on Gemini, etc.) but you still don't want a window in the way.
    args.push("--window-position=-32000,-32000", "--window-size=1280,800");
  }

  //[[ The page Chrome opens first: the bridge's dashboard (index.js sets this). A URL on
  //   the command line becomes the first tab of the first window.
  //   As an app window (BRIDGE_START_AS_APP), it has no tab strip and Chrome opens every other
  //   tab in a normal window beside it (startup/dashboardWindow.js). ]]
  if (process.env.BRIDGE_START_URL)
    args.push(
      process.env.BRIDGE_START_AS_APP
        ? `--app=${process.env.BRIDGE_START_URL}`
        : process.env.BRIDGE_START_URL,
    );

  return args;
}
