const escape = (value) =>
  String(value).replace(/[&<>"']/g, (c) => "&#" + c.charCodeAt(0) + ";");
function page(title, content, headers = new Headers()) {
  headers.set("Content-Type", "text/html; charset=utf-8");
  headers.set("Cache-Control", "no-store");
  headers.set(
    "Content-Security-Policy",
    "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; form-action 'self'; base-uri 'none'",
  );
  headers.set("Referrer-Policy", "no-referrer");
  return new Response(
    `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><style>body{max-width:42rem;margin:8vh auto;padding:1rem;font:17px/1.5 system-ui;color:#143e38;overflow-wrap:anywhere}form{padding:1rem;border:1px solid #acc6bf;border-radius:12px;margin:1rem 0}button{background:#075a4b;color:white;font:inherit;padding:.4rem .9rem;border:none;border-radius:8px;margin:.3rem}button:first-of-type{background:#e8eeed;color:#143e38}pre{white-space:pre-wrap;unicode-bidi:plaintext}small{color:#49635f}</style><main><small>Browser AI Bridge / OpenBot</small><h1>${title}</h1>${content}</main></html>`,
    { headers },
  );
}
const buttons =
  '<button name="decision" value="deny">Deny</button><button name="decision" value="allow">Allow</button>';
export async function consent(request, oauth, origin) {
  if (request.method === "GET") {
    const query = new URL(request.url).search;
    const auth = await oauth.parseAuthRequest(
      new Request(origin + "/authorize" + query),
    );
    const info = await oauth.describeConsent(auth);
    if (
      !info.redirectUri.startsWith("https://") ||
      info.redirectIsLoopback ||
      auth.codeChallengeMethod !== "S256" ||
      !auth.codeChallenge
    )
      return new Response("HTTPS callback and PKCE S256 required", {
        status: 400,
      });
    const { handle, headers } = await oauth.beginConsent(auth);
    return page(
      "Connect to OpenBot?",
      `<p>Check the callback host before allowing this connection.</p><form method="post"><p>Client name (unverified) <bdi>${escape(info.clientName)}</bdi></p><strong>${escape(info.redirectHost)}</strong><p>${escape(info.redirectUri)}</p><p>The openbot permission lists allowed agents, proposes tasks and reads this connection’s results. Each task requires separate approval.</p><input type="hidden" name="handle" value="${escape(handle)}">${buttons}</form>`,
      headers,
    );
  }
  const form = await request.formData();
  const handle = form.get("handle");
  if (form.get("decision") !== "allow") {
    const { headers } = await oauth.denyConsent(request, handle);
    return new Response(null, { status: 303, headers });
  }
  const { request: auth, headers } = await oauth.approveConsent(
    request,
    handle,
    { scope: ["openbot"] },
  );
  const client = new URL(auth.redirectUri).hostname;
  const { redirectTo } = await oauth.completeAuthorization({
    request: auth,
    userId: "operator",
    metadata: { client },
    scope: ["openbot"],
    props: { owner: crypto.randomUUID(), client },
  });
  headers.set("Location", redirectTo);
  return new Response(null, { status: 303, headers });
}
export async function review(request, call) {
  let message = "";
  if (request.method === "POST") {
    const form = await request.formData();
    const r = await call({
      op: "decide",
      taskId: form.get("taskId"),
      allow: form.get("decision") === "allow",
    });
    message = escape(r.body.state ?? r.body.error ?? "Review unavailable");
  }
  const r = await call({ op: "pending" });
  const tasks = r.body.tasks ?? [];
  return page(
    "OpenBot requests",
    `<p>${message}</p><p>Allow only requests you recognize. The agent can use its local permissions and the calling app can read its answer.</p>${tasks.map((t) => `<form method="post"><bdi>${escape(t.client)}</bdi> → <bdi>${escape(t.agentId)}</bdi><pre>${escape(t.prompt)}</pre><input type="hidden" name="taskId" value="${escape(t.taskId)}">${buttons}</form>`).join("") || (r.status === 200 ? "No pending requests." : "OpenBot relay unavailable.")}<p><a href="/openbot">Refresh requests</a></p>`,
  );
}
