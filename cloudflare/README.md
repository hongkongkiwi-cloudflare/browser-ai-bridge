# Personal Gemini and Muse bridge on Cloudflare

A Worker authenticates each request. One Durable Object routes it to one Cloudflare Container running Chromium, Patchright, the upstream REST bridge and a virtual display. No laptop, tunnel or external browser host needs to stay online. This fork exposes a small REST interface. An MCP client would still need an adapter.

## Deploy

Use a Workers Paid account with Containers enabled, Docker with Linux AMD64 build support and Wrangler 4.176 or later. Run from the repository root. The first deploy denies access until you configure secrets.

```sh
wrangler whoami
wrangler deploy
wrangler secret put ACCESS_AUD
wrangler secret put API_TOKEN
```

Configure a hostname-based Cloudflare Access self-hosted application with a restrictive allow policy. Set `ACCESS_AUD` to its application audience tag. Use the hostname-based policy for WebSocket support. Give only `/api/ask` and `/api/ping` more specific bypass policies for programmatic callers. The Worker still requires an independent random 64-character hex `API_TOKEN` on both routes. Protect this token because prompts can trigger connected tools.

1. Open the HTTPS Worker URL and sign in through Cloudflare Access. The virtual desktop opens via noVNC. Allow time for the cold start.
2. Sign in manually on the Gemini and Muse tabs. You can switch tabs with Ctrl+Tab. Provider restrictions or login challenges may prevent cloud-hosted sign-in. A successful ping only indicates browser readiness.
3. Wait for sign-in to finish and the profile to settle. Save a checkpoint before the 20-minute inactivity timeout. Run this in the signed-in dashboard browser console.

```js
await fetch("/checkpoint", {method:"POST", headers:{"X-Bridge-Admin":"1"}}).then(r=>r.text())
```

## Call either assistant

Set `BRIDGE` to the Worker origin without a trailing slash. Supply `API_TOKEN` through your secret manager. Use `gemini` or `muse`. Only the provider and a text prompt (up to 32,000 characters) pass through.

```sh
curl --fail-with-body -H "Authorization: Bearer $API_TOKEN" "$BRIDGE/api/ping"
curl --fail-with-body -H "Authorization: Bearer $API_TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"provider":"gemini","prompt":"Reply with hello"}' "$BRIDGE/api/ask"
```

Send one request at a time. Muse uses a continuing conversation. If a request times out, check the desktop before retrying to avoid duplicate actions.

## Storage and upgrades

[Cloudflare snapshots](https://developers.cloudflare.com/containers/guides/snapshots/) capture the whole filesystem, including sensitive profile data, downloads, logs and the application version. They do not save RAM or guarantee that a login survives. Each checkpoint creates a new snapshot. The next cold start uses the last saved snapshot. Later changes are discarded unless you checkpoint again. Container runtime and registry storage can incur charges.

Before upgrading the image or resetting the profile, disable future restores, then allow the current container to stop. This does not log out active sessions or delete registry data.

```js
await fetch("/forget", {method:"POST", headers:{"X-Bridge-Admin":"1"}}).then(r=>r.text())
```

Revoke old sessions with each provider and delete obsolete snapshots in Cloudflare, newest children first. Never publish the image with a browser profile baked in. Keep container ports private. The desktop and loopback services rely on the Worker for external authentication. Use dedicated accounts and avoid untrusted browsing. Upstream launches Chromium without its sandbox.

## Verify locally

```sh
node --test cloudflare/test.mjs
wrangler deploy --dry-run --containers-rollout none
docker build -t bridge-check .
docker run --rm --name bridge-check --shm-size=512m bridge-check
```

In another shell, run `docker exec bridge-check node -e 'fetch("http://127.0.0.1:8080/api/ping").then(r=>r.text()).then(console.log)'`. No published ports are required. The Worker dry run does not execute Cloudflare's snapshot service.
