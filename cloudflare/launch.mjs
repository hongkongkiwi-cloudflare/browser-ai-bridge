// Browser settings shared by the managed relay. Patchright needs the installed
// Google Chrome Stable channel, not its bundled Chrome for Testing build.
export function browserLaunchOptions(config = {}) {
  const channel = config.channel ?? "chrome";
  return {
    channel,
    headless: config.headless ?? true,
    viewport: null,
    chromiumSandbox: true,
    ignoreDefaultArgs: [
      // Chrome warns about this Patchright default in visible windows.
      "--disable-blink-features=AutomationControlled",
      // Chrome Stable renders WebGL on the GPU, so it does not need the less
      // secure software renderer. Other channels keep it for WebGL support.
      ...(channel === "chrome" ? ["--enable-unsafe-swiftshader"] : []),
    ],
  };
}
