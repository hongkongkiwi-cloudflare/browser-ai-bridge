# Browser AI Bridge on Workers

Cloudflare hosts the authenticated dashboard and API. A Workers Durable Object holds one outbound WebSocket from your local computer and can hibernate between requests. Browser automation runs locally with Patchright. No Docker, Cloudflare Containers, hosted browser, snapshots or VNC are needed. Workers and Durable Object usage can still incur charges.

## Deploy

Run `wrangler deploy` from the repository root. Protect the hostname with a Cloudflare Access self-hosted application restricted to your identity. Give only the exact paths `/api/ping` and `/api/ask` more specific Access bypass rules for programmatic use. Configure three Worker secrets using `wrangler secret put NAME`.

- `ACCESS_AUD` is the Access application audience for the dashboard.
- `API_TOKEN` is a random 32-byte hex token for sending prompts.
- `RELAY_TOKEN` is a different random 32-byte hex token for the local relay. Anyone with this token can receive prompts and supply responses.

## Connect your browser

Use Node 22 or later and run `npm ci`. Follow the local setup in the root README with `BROWSER_AI_PROVIDERS=gemini,muse` and port 3333. Sign in to both providers locally. Keep the bridge on loopback. In a second terminal set `BRIDGE` to the HTTPS Worker origin and supply `RELAY_TOKEN` through a secret manager. Run `node cloudflare/connect.mjs`. Stop with Ctrl+C. The dashboard shows whether the relay is connected. Provider sign-in is separate.

Open the Worker URL and sign in through Access. Up to 13 calls may be in flight. A busy session can reject overlapping turns. Requests are never queued while offline. After a timeout check the local provider before retrying.

    curl -H "Authorization: Bearer $API_TOKEN" "$BRIDGE/api/ping"
    curl -H "Authorization: Bearer $API_TOKEN" -H 'Content-Type: application/json' -d '{"provider":"gemini","prompt":"Hello"}' "$BRIDGE/api/ask"

Use `node --test cloudflare/test.mjs` and `wrangler deploy --dry-run` to verify the Worker.

## T3 Code and other MCP clients

Run `node /absolute/path/cloudflare/mcp.mjs` as a stdio MCP server. For a local connection, set `BRIDGE_SOCKET` to the private daemon socket. Alternatively set the HTTPS `BRIDGE` origin and supply `API_TOKEN` through the client secret store. Only one connection method is needed. Local requests go straight to the daemon, including while the remote relay is offline.

The tools are `providers`, `check_login`, `ask`, `ask_parallel`, `start_session`, `list_sessions`, `continue_session` and `close_session`. Sessions represent live tabs. Start one explicitly for follow-up turns. Closing a session leaves provider history intact. Muse uses one continuing thread. The login check reads page indicators and can be inconclusive.

For the local background service, set `BRIDGE_CONFIG` to a private JSON file in an owner-only directory with `bridge` (HTTPS Worker origin), `RELAY_TOKEN`, `profile` (dedicated persistent Patchright directory) and `executablePath` (installed Chromium executable). Run `node cloudflare/daemon.mjs` under your service manager instead of the standalone connector. This creates `bridge.sock` beside the file and opens a headless browser on demand. Sign in separately using the same profile while the service is stopped. The upstream engine writes local session logs. Protect this directory and treat both the socket and the authenticated dashboard as access to the signed-in accounts.

## Extended requests

POST JSON to `/api/ask` with a bearer token. Omit `op` for a single prompt. Explicit fallback is ordered. Parallel mode sends the prompt to every selected provider. Never include sensitive data unless you intend to share it with all selected services.

```json
{"op":"parallel","providers":["gemini","muse"],"prompt":"Compare these options","mode":"thinking"}
```

Other commands are `create` with provider and optional mode, `list`, `close` with sessionId, `ask` with sessionId and prompt, `auth` with providers, and `health`. Mode selection is best effort. Use one base64 attachment (`attachment` object with mimeType and data for MCP, one entry in `images` for HTTP). Supported formats include PNG, JPEG, GIF, WebP, PDF, plain text, Markdown, CSV and JSON. The whole request must fit within 8 MiB. Provider-specific limitations still apply. Check attachment warnings before relying on a response. A timeout does not cancel a provider action. Check the original session before retrying.

Run `node --test cloudflare/*test.mjs` to test both transport layers. These tests use simulated assistants.
