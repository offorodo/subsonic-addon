# Subsonic → BitChord Addon

A Cloudflare Worker that bridges a Subsonic-compatible music server to BitChord's addon system.

## Why I Made This

I created this addon because I wanted to use my own **Subsonic music server with BitChord**, but BitChord does not support Subsonic — not even in its native app.

Instead of modifying BitChord itself, I built an independent compatibility layer using a Cloudflare Worker. It translates the Subsonic server's responses and media access into a format BitChord can work with as an addon.

In short, this project makes Subsonic usable with BitChord without requiring changes to the original BitChord application.

## How It Works

The Cloudflare Worker acts as a bridge between BitChord and the Subsonic server:

1. BitChord sends addon requests to the Worker.
2. The Worker communicates with the Subsonic-compatible server API.
3. It adapts search results and track information for BitChord.
4. It creates protected playback URLs and proxies media requests.
5. For original-file streaming, it forwards HTTP byte-range requests so the player can request only the portions it needs.

## Features

- Searches the Subsonic library using the Subsonic `search3` endpoint.
- Streams original files with HTTP byte-range forwarding.
- Optional MP3 transcoding at 320 kbps or 128 kbps.
- Returns cover art through a signed Worker URL.
- Signs media URLs so Subsonic credentials are not exposed in returned playback URLs.
- Provides a BitChord-compatible addon manifest and routes.

## Deploy to Cloudflare Workers

1. Create or open a Worker in the Cloudflare dashboard.
2. Replace its code with [worker.js](./worker.js) and deploy.
3. In **Settings → Variables and Secrets**, add the variables below. Mark passwords and keys as **Secrets**.
4. Save and deploy again.

### Required variables

| Variable | Description |
| --- | --- |
| `SUBSONIC_URL` | Base URL of your Subsonic server, for example `https://music.example.com` |
| `SUBSONIC_USER` | Subsonic username |
| `SUBSONIC_PASS` | Subsonic password |
| `ADDON_KEY` | Private URL path key used to protect addon endpoints |

### Optional variables

| Variable | Description |
| --- | --- |
| `AUTH_MODE` | Set to `password` to use Subsonic's legacy password auth. Any other value uses token/salt authentication. |

## Add to BitChord

Use this manifest URL in the BitChord HQ addon settings:

```
https://YOUR-WORKER-DOMAIN/YOUR-ADDON-KEY/manifest.json
```

Replace both placeholders with your deployed Worker hostname and the exact `ADDON_KEY` value.

## Routes

- `GET /<ADDON_KEY>/manifest.json` — addon manifest
- `GET /<ADDON_KEY>/search?q=<query>` — search tracks
- `GET /<ADDON_KEY>/stream/<song-id>?quality=lossless|high|low` — create a signed stream URL
- `GET /media/<signed-id>?mode=...` — proxy media and forward Range requests
- `GET /art/<cover-id>?sig=...` — proxy cover art

## Security

- Never commit real Subsonic credentials, `ADDON_KEY`, or other secrets.
- Store sensitive values as Cloudflare Worker Secrets, not plaintext variables.
- Keep the `ADDON_KEY` private; it is part of the manifest and addon API path.
- This repository contains Worker source only. It does not contain your Cloudflare account settings or secrets.

## Notes

This repository contains the Worker source code. Updating this GitHub repository does not automatically change the live Cloudflare Worker unless you configure a separate deployment workflow.

---

**Built to bridge a gap in BitChord's provider support — without modifying BitChord itself.**
