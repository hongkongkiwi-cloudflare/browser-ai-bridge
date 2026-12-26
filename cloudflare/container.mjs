export async function handleContainer(ctx, request) {
  const url = new URL(request.url);
  const path = url.pathname;
  const runtime = ctx.container;
  if (path === "/forget") {
    await ctx.storage.delete("profile");
    return new Response(
      "Restore disabled. Existing registry snapshots remain.",
    );
  }
  if (path === "/checkpoint") {
    if (!runtime.running)
      return new Response("Open desktop first", { status: 409 });
    const checkpoint = await runtime.snapshotContainer({
      name: "bridge-" + Date.now(),
    });
    await ctx.storage.put("profile", checkpoint);
    return new Response("Snapshot saved");
  }
  if (!runtime.running) {
    const containerSnapshot = await ctx.storage.get("profile");
    if (!runtime.running)
      runtime.start({
        ...(containerSnapshot
          ? { containerSnapshot }
          : { image: runtime.images.base }),
        instance: "standard-2",
        enableInternet: true,
      });
  }
  await runtime.setInactivityTimeout(20 * 60 * 1000);
  const api = path.startsWith("/api/");
  const port = runtime.getTcpPort(api ? 8080 : 6080);
  // Only retry readiness probes. A second prompt could duplicate actions.
  for (let attempt = 0; attempt < 60; attempt++) {
    try {
      const probe = await port.fetch(
        "http://container" + (api ? "/api/ping" : "/vnc.html"),
        { signal: AbortSignal.timeout(1500) },
      );
      await probe.body?.cancel();
      if (probe.ok) {
        url.protocol = "http:";
        url.host = "container";
        return port.fetch(new Request(url, request));
      }
    } catch {
      /* port still starting */
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return new Response("Browser unavailable", { status: 503 });
}
