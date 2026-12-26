# Browser AI Bridge on Workers

Cloudflare hosts the authenticated dashboard and API. A Workers Durable Object holds one outbound WebSocket from your local computer and can hibernate between requests. Browser automation runs locally with Patchright. No Docker, Cloudflare Containers, hosted browser, snapshots or VNC are needed. Workers and Durable Object usage can still incur charges.

## Deploy

Run `wrangler deploy` from the repository root. Protect the hostname with a Cloudflare Access self-hosted application restricted to your identity. Give only the exact paths `/api/ping` and `/api/ask` more specific Access bypass rules for programmatic use. Configure three Worker secrets using `wrangler secret put NAME`.

- `ACCESS_AUD` is the Access application audience for the dashboard.
- `API_TOKEN` is a random 32-byte hex token for sending prompts.
- `RELAY_TOKEN` is a different random 32-byte hex token for the local relay. Anyone with this token can receive prompts and supply responses.

## Connect your browser

Use Node 22 or later and run `npm ci`. Follow the local setup in the root README with `BROWSER_AI_PROVIDERS=gemini,muse` and port 3333. Sign in to both providers locally. Keep the bridge on loopback. In a second terminal set `BRIDGE` to the HTTPS Worker origin and supply `RELAY_TOKEN` through a secret manager. Run `node cloudflare/connect.mjs`. Stop with Ctrl+C. The dashboard shows whether the relay is connected. Provider sign-in is separate.

Open the Worker URL and sign in through Access. Send one prompt at a time. Requests are never queued while offline. After a timeout check the local provider before retrying.

    curl -H "Authorization: Bearer $API_TOKEN" "$BRIDGE/api/ping"
    curl -H "Authorization: Bearer $API_TOKEN" -H 'Content-Type: application/json' -d '{"provider":"gemini","prompt":"Hello"}' "$BRIDGE/api/ask"

Use `node --test cloudflare/test.mjs` and `wrangler deploy --dry-run` to verify the Worker.
