# Browser AI Bridge on Workers

Cloudflare hosts the authenticated dashboard and API. A Workers Durable Object holds one outbound WebSocket from your local computer and can hibernate between requests. Browser automation runs locally with Patchright. No Docker, Cloudflare Containers, hosted browser, snapshots or VNC are needed. Workers and Durable Object usage can still incur charges.

## Deploy

Run `npm ci` followed by `wrangler deploy` from the repository root. Protect the hostname with a Cloudflare Access self-hosted application restricted to your identity. Give the paths `/api/ping` and `/api/ask` (including its `/v1` routes) more specific Access bypass rules for programmatic use. Configure three Worker secrets using `wrangler secret put NAME`.

- `ACCESS_AUD` is the Access application audience for the dashboard.
- `API_TOKEN` is a random 32-byte hex token for sending prompts.
- `RELAY_TOKEN` is a different random 32-byte hex token for the local relay. Anyone with this token can receive prompts and supply responses.

## Connect your browser

Use Node 22 or later and run `npm ci`. Follow the local setup in the root README with `BROWSER_AI_PROVIDERS=gemini,muse` and port 3333. Sign in to both providers locally. Keep the bridge on loopback. In a second terminal set `BRIDGE` to the HTTPS Worker origin and supply `RELAY_TOKEN` through a secret manager. Run `node cloudflare/connect.mjs`. Stop with Ctrl+C. The dashboard shows whether the relay is connected. Provider sign-in is separate.

Open the Worker URL and sign in through Access. Up to 13 calls may be in flight. A busy session can reject overlapping turns. Ordinary prompts require an online relay. After a timeout check the local provider before retrying.

    curl -H "Authorization: Bearer $API_TOKEN" "$BRIDGE/api/ping"
    curl -H "Authorization: Bearer $API_TOKEN" -H 'Content-Type: application/json' -d '{"provider":"gemini","prompt":"Hello"}' "$BRIDGE/api/ask"

Use `node --test cloudflare/test.mjs` and `wrangler deploy --dry-run` to verify the Worker.

## T3 Code and other MCP clients

Run `node /absolute/path/cloudflare/mcp.mjs` as a stdio MCP server. For a local connection, set `BRIDGE_SOCKET` to the private daemon socket. Alternatively set the HTTPS `BRIDGE` origin and supply `API_TOKEN` through the client secret store. Only one connection method is needed. Local requests go straight to the daemon, including while the remote relay is offline.

The core chat tools are `providers`, `check_login`, `ask`, `ask_parallel`, `start_session`, `list_sessions`, `continue_session` and `close_session`. Sessions represent live tabs. Start one explicitly for follow-up turns. Closing a session leaves provider history intact. Muse uses one continuing thread. The login check reads page indicators and can be inconclusive.

For the local background service, set `BRIDGE_CONFIG` to a private JSON file in an owner-only directory with `bridge` (HTTPS Worker origin), `RELAY_TOKEN` and `profile` (dedicated persistent Patchright directory). Run `node cloudflare/daemon.mjs` under your service manager instead of the standalone connector. This creates `bridge.sock` beside the file and opens the installed Google Chrome Stable channel through Patchright on demand, with no fixed viewport. The relay omits Patchright’s `--disable-blink-features=AutomationControlled` switch to avoid Chrome’s unsupported flag warning. Set `headless: false` in that file for a headed browser; the default remains headless for the background service. Sign in separately using the same profile while the service is stopped. The managed daemon disables upstream transcript files by default. Protect this directory and treat both the socket and the authenticated dashboard as access to the signed-in accounts.

## Extended requests

POST JSON to `/api/ask` with a bearer token. Omit `op` for a single prompt. Explicit fallback is ordered. Parallel mode sends the prompt to every selected provider. Never include sensitive data unless you intend to share it with all selected services.

```json
{"op":"parallel","providers":["gemini","muse"],"prompt":"Compare these options","mode":"thinking"}
```

Other commands are `create` with provider and optional mode, `list`, `close` with sessionId, `ask` with sessionId and prompt, `auth` with providers, and `health`. Mode selection is best effort. Use one base64 attachment (`attachment` object with mimeType and data for MCP, one entry in `images` for HTTP). Supported formats include PNG, JPEG, GIF, WebP, PDF, plain text, Markdown, CSV and JSON. The whole request must fit within 8 MiB. Provider-specific limitations still apply. Check attachment warnings before relying on a response. A timeout does not cancel a provider action. Check the original session before retrying.

Run `node --test cloudflare/*test.mjs` to test both transport layers. These tests use simulated assistants.

## Connections and client APIs

The Access dashboard shows the relay, on-demand browser, cached sign-in checks, cooldowns and activity counts. It has no chat or file controls. The dashboard credential can request diagnostics or check sign-in. Only a separately authenticated client can submit work or read replies. This deployment is single-owner. Every authorized API client shares the same browser accounts, tasks and sessions. Never share the API token with untrusted clients.

- Streamable HTTP MCP uses `/api/ask?mcp` with an Authorization bearer header. It uses stateless JSON responses to POST. The local stdio server exposes the same tools.
- The OpenAI-compatible base URL is `/api/ask/v1`. It supports models and text chat completions, including SSE with `stream: true`. Set the model to a provider ID. Multi-message requests send the supplied conversation as a single prompt. Tool calls, sampling controls, token accounting and the Responses API are outside this adapter.
- Streaming uses a background task. The SSE response includes an X-Task-Id header. Gemini and Muse can emit incremental text from new response blocks. Other providers can return only the final chunk. On a rewrite error retrieve the final result by task ID. Disconnecting does not cancel the task.
- Use `connections` for status without launching the browser. A connected socket alone says nothing about sign-in. Use `check_login` for fresh probes. Provider capabilities describe supported controls, and an unknown effective mode means selection could not be verified. Managed uploads stop if the provider cannot confirm the attachment.
- Start an explicit session to keep a tab open. `list_sessions` includes the sliding expiry. Successful follow-ups bookmark up to 50 Gemini conversation URLs and shared Muse threads locally. Use `conversation_history`, `resume_conversation` or `forget_conversation`. Bookmarks contain identifiers and timestamps. Forgetting a bookmark leaves provider history intact. Muse has a single shared thread and may request approvals. Review approvals directly in Muse.

## Background work

Use the managed daemon for durable tasks. Supply a new random key for each intentional submission. Reusing the same key and arguments returns the original task during retention. An example MCP call to `submit_task` takes these arguments.

```json
{"key":"example-comparison-001","providers":["gemini","muse"],"prompt":"List three ways to test a parser."}
```

Add `synthesizeWith` only to share the responses with that named participant for an additional comparison turn. For HTTP add `op` set to `submit_task`. Poll `get_task_status` and `get_task_result` with the returned taskId. `list_tasks` shows metadata. `cancel_task` stops queued work or attempts to close an active tab. A provider can continue an already submitted action. `retry_task` with confirm set to true repeats unsuccessful destinations under a new key. Always check the provider first for delivery_unknown. `forget_task` deletes completed local work and media.

The daemon stores submitted prompts, attachments and answers in the private tasks directory for one hour from submission, with up to 64 retained jobs. It runs up to four jobs and serializes background work per provider. Synchronous chat does not create these records. Managed transcript files and failure snapshots are off by default. BRIDGE_TRANSCRIPTS=1 and BRIDGE_SNAPSHOTS=1 opt into content logging. Use `node cloudflare/purge.mjs --confirm` in the installed app directory with the daemon stopped and BRIDGE_CONFIG set to remove local managed logs, task records and bookmarks. It leaves credentials, provider history, browser profiles and remote queued work intact.

Remote submissions with `queueOffline: true` explicitly permit a disconnected Worker to retain the request in Durable Object storage until handoff or expiry. Each offline request must fit 60 KB. The queue holds 20 for up to an hour, with periodic cleanup. Results live on the relay computer. Keep it awake to execute work. An uncertain handoff will not be sent again automatically. Inspect local tasks before retrying.

### Experimental Gemini tools

Submit a single Gemini task with kind set to research, image or video and confirm set to true only after authorizing account quota usage. Tool availability depends on the signed-in account, English controls and current site layout. A research task waits at awaiting_approval. Read the plan from get_task_result and call approve_research with the task ID and confirm set to true only after the user approves that plan. The adapter checks the plan again before clicking. Reports and media use page indicators and can time out. Citations contain visible response links, which may be incomplete. Read generated media through get_artifact in 256 KiB base64 chunks, advancing offset to nextOffset until null. Browser-readable files up to 32 MiB are supported. Site restrictions can prevent extraction.

## OpenBot

To use the outbound MCP server from one OpenBot agent, set `BRIDGE_OPENBOT=1` alongside `BRIDGE_SOCKET` in that agent's stdio configuration. This limits discovery to `check_login`, `ask_gemini`, `ask_meta_ai`, `ask_muse` and text-only `ask_parallel` for these three destinations. These tools use signed-in web sessions. Send only information intended for each recipient. Meta AI chat is an experimental adapter for www.meta.ai with an 8,000 character limit. Its signed-in composer and response selectors still need verification in a supported region. A country block is reported as unavailable. Muse has separate credentials and one persistent thread.

The optional reverse connector uses a second Worker with its own Durable Object, relay secret and OAuth KV namespace. Deploy `cloudflare/openbot-worker.mjs` with `OPENBOT_ORIGIN` and `DASHBOARD_ORIGIN` set to canonical HTTPS origins without trailing slashes. Bind `OPENBOT_RELAY` to OpenBotRelay with a SQLite migration, configure `OAUTH_KV` and set a fresh `RELAY_TOKEN`. Bind the dashboard's `OPENBOT_ADMIN` service to that Worker's named OpenBotAdmin entrypoint. Keep both `/openbot` and `/openbot/authorize` behind the existing owner-only Access policy. Never give OAuth clients a relay token or the outbound API key.

Create a local OpenBot MCP grant for one separate receiving agent, limited to tasks, and configure the managed daemon's optional `openbot` object with `bridge` (the connector origin), `token` (the new relay token), `script` (absolute path to OpenBot's openbot-mcp.mjs) and `grant` (local grant name). Keep this configuration owner-only. The receiving agent should have minimal privileges and no outbound assistant tools. Approval permits that agent to run with its existing permissions. The integration does not sandbox the agent.

Add the connector origin followed by `/mcp` to a compatible assistant. Check the callback hostname and grant access through the owner dashboard. The endpoint supports dynamic registration and OAuth authorization codes with S256 PKCE. Clients can list agents, propose tasks with a unique requestId, and retrieve their own status and answers. The owner reviews each proposal on `/openbot`. No public tool approves requests. Separate agent roles and per-task approvals prevent automatic delegation loops. The relay retains up to 30 requests locally for one hour, with at most eight awaiting approval. OpenBot retains its own task history. Check OpenBot before resubmitting any request marked delivery_unknown. To disable the connector, revoke its local grant, remove the daemon option and restart the daemon.
