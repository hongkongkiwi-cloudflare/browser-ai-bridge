// Browser settings shared by the managed relay. Patchright needs the installed
// Google Chrome Stable channel, not its bundled Chrome for Testing build.
export function browserLaunchOptions(config = {}) {
  return {
    channel: config.channel ?? "chrome",
    headless: config.headless ?? true,
    viewport: null,
    chromiumSandbox: true,
    // Chrome warns about this Patchright default in visible windows.
    ignoreDefaultArgs: ["--disable-blink-features=AutomationControlled"],
  };
}
