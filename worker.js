var __defProp = Object.defineProperty;
var __name = (target, value) => __defProp(target, "name", { value, configurable: true });

// worker.js
var MANIFEST = {
  id: "personal.subsonic.bridge",
  name: "My Subsonic",
  version: "1.0.0",
  resources: ["search", "stream"],
  settings: [
    {
      key: "quality",
      type: "select",
      label: "Audio quality",
      default: "lossless",
      options: [
        { value: "lossless", label: "Original file" },
        { value: "high", label: "MP3 320 kbps" },
        { value: "low", label: "MP3 128 kbps" }
      ]
    }
  ]
};
var MEDIA_TTL = 6 * 60 * 60;
var LOSSLESS = /* @__PURE__ */ new Set(["flac", "wav", "aiff", "aif", "alac", "ape", "wv", "dsf", "dff"]);
var enc = new TextEncoder();
var worker_default = {
  async fetch(request, env) {
    try {
      return await route(request, env);
    } catch (err) {
      console.log("error:", err.message);
      return json({ error: err.message }, err.status || 502);
    }
  }
};
async function route(request, env) {
  for (const name of ["SUBSONIC_URL", "SUBSONIC_USER", "SUBSONIC_PASS", "ADDON_KEY"]) {
    if (!env[name]) throw fail(500, `Missing variable ${name}`);
  }
  if (request.method !== "GET" && request.method !== "HEAD") return json({ error: "method" }, 405);
  const url = new URL(request.url);
  const parts = url.pathname.split("/").filter(Boolean);
  if (parts[0] === "media" && parts[1]) return media(request, env, url, decodeURIComponent(parts[1]));
  if (parts[0] === "art" && parts[1]) return art(env, url, decodeURIComponent(parts[1]));
  if (parts[0] !== env.ADDON_KEY) return json({ error: "not found" }, 404);
  if (parts[1] === "manifest.json" || parts.length === 1) return json(MANIFEST);
  if (parts[1] === "search") return search(env, url);
  if (parts[1] === "stream" && parts[2]) return stream(env, url, decodeURIComponent(parts[2]));
  return json({ error: "not found" }, 404);
}
__name(route, "route");
async function search(env, url) {
  const q = (url.searchParams.get("q") || "").trim();
  if (!q) return json({ tracks: [] });
  let songs = await searchSongs(env, q);
  if (!songs.length) {
    const clean = q.replace(/[([{][^)\]}]*[)\]}]/g, " ").replace(/\b(feat|ft)\.?\s.*$/i, " ").replace(/\s+/g, " ").trim();
    if (clean && clean !== q) songs = await searchSongs(env, clean);
  }
  const tracks = await Promise.all(
    songs.map(async (s) => {
      const track = {
        id: String(s.id),
        title: s.title,
        artist: s.artist || "",
        album: s.album || "",
        duration: s.duration || 0,
        format: (s.suffix || "").toLowerCase(),
        audioQuality: isLossless(s) ? "LOSSLESS" : "HIGH"
      };
      if (s.coverArt) {
        const cover = String(s.coverArt);
        const sig = await sign(env, `art.${cover}`);
        track.artworkURL = `${url.origin}/art/${encodeURIComponent(cover)}?sig=${sig}`;
      }
      return track;
    })
  );
  return json({ tracks });
}
__name(search, "search");
async function searchSongs(env, query) {
  const body = await api(env, "search3", { query, songCount: 25, albumCount: 0, artistCount: 0 });
  return body.searchResult3?.song || [];
}
__name(searchSongs, "searchSongs");
async function stream(env, url, id) {
  const song = (await api(env, "getSong", { id })).song;
  if (!song) return json({ error: "not found" }, 404);
  const quality = (url.searchParams.get("quality") || "lossless").toLowerCase();
  const cap = quality === "low" ? 128 : quality === "high" ? 320 : 0;
  const suffix = (song.suffix || "").toLowerCase();
  const transcode = cap > 0 && (isLossless(song) || (song.bitRate || 0) > cap);
  const mode = transcode ? String(cap) : "raw";
  const exp = Math.floor(Date.now() / 1e3) + MEDIA_TTL;
  const sig = await sign(env, `media.${id}.${mode}.${exp}`);
  const out = {
    url: `${url.origin}/media/${encodeURIComponent(id)}?mode=${mode}&exp=${exp}&sig=${sig}`,
    manifest: "none",
    encrypted: false
  };
  if (transcode) {
    Object.assign(out, { format: "mp3", codec: "mp3", container: "mp3", bitrate: cap, quality: `MP3 ${cap} kbps` });
  } else {
    const codec = codecOf(song);
    Object.assign(out, { format: suffix, codec, container: suffix });
    if (song.bitRate) out.bitrate = song.bitRate;
    if (song.samplingRate) out.sampleRate = song.samplingRate;
    if (song.bitDepth) out.bitDepth = song.bitDepth;
    out.quality = isLossless(song) ? "Lossless" : `${codec.toUpperCase()} ${song.bitRate || ""} kbps`;
  }
  return json(out);
}
__name(stream, "stream");
async function media(request, env, url, id) {
  const mode = url.searchParams.get("mode") || "";
  const exp = Number(url.searchParams.get("exp"));
  const ok = exp > Date.now() / 1e3 && await verify(env, `media.${id}.${mode}.${exp}`, url.searchParams.get("sig"));
  if (!ok) return json({ error: "expired or invalid link" }, 403);
  const params = mode === "raw" ? { id, format: "raw" } : { id, format: "mp3", maxBitRate: mode, estimateContentLength: true };
  const headers = {};
  const range = request.headers.get("Range");
  if (range) headers.Range = range;
  const res = await fetch(await restUrl(env, "stream", params), { method: request.method, headers });
  return passThrough(res, "private, no-store");
}
__name(media, "media");
async function art(env, url, id) {
  if (!await verify(env, `art.${id}`, url.searchParams.get("sig"))) {
    return json({ error: "invalid link" }, 403);
  }
  const res = await fetch(await restUrl(env, "getCoverArt", { id, size: 600 }));
  return passThrough(res, "public, max-age=86400");
}
__name(art, "art");
function passThrough(res, cacheControl) {
  const type = res.headers.get("Content-Type") || "";
  if (/json|xml|text\/html/i.test(type)) return json({ error: "upstream refused the request" }, 502);
  const headers = new Headers();
  for (const h of ["Content-Type", "Content-Length", "Content-Range", "Accept-Ranges", "Last-Modified", "ETag"]) {
    const v = res.headers.get(h);
    if (v) headers.set(h, v);
  }
  headers.set("Cache-Control", cacheControl);
  return new Response(res.body, { status: res.status, headers });
}
__name(passThrough, "passThrough");
async function restUrl(env, method, params) {
  const u = new URL(`${env.SUBSONIC_URL.replace(/\/+$/, "")}/rest/${method}.view`);
  const auth = { u: env.SUBSONIC_USER, v: "1.16.1", c: "bitchord-bridge", f: "json" };
  if (env.AUTH_MODE === "password") {
    auth.p = "enc:" + hex(enc.encode(env.SUBSONIC_PASS));
  } else {
    const salt = hex(crypto.getRandomValues(new Uint8Array(8)));
    auth.s = salt;
    auth.t = hex(await crypto.subtle.digest("MD5", enc.encode(env.SUBSONIC_PASS + salt)));
  }
  for (const [k, v] of Object.entries({ ...auth, ...params })) u.searchParams.set(k, v);
  return u.toString();
}
__name(restUrl, "restUrl");
async function api(env, method, params) {
  const res = await fetch(await restUrl(env, method, params));
  if (!res.ok) throw fail(502, `Subsonic server returned HTTP ${res.status}`);
  const body = (await res.json())["subsonic-response"];
  if (body?.status !== "ok") {
    const code = body?.error?.code;
    throw fail(code === 70 ? 404 : 502, body?.error?.message || "Bad Subsonic response");
  }
  return body;
}
__name(api, "api");
function isLossless(s) {
  const suffix = (s.suffix || "").toLowerCase();
  return LOSSLESS.has(suffix) || suffix === "m4a" && s.bitRate > 500;
}
__name(isLossless, "isLossless");
function codecOf(s) {
  const suffix = (s.suffix || "").toLowerCase();
  if (suffix === "m4a") return isLossless(s) ? "alac" : "aac";
  return { ogg: "vorbis", oga: "vorbis", wav: "pcm" }[suffix] || suffix;
}
__name(codecOf, "codecOf");
async function hmacKey(env) {
  return crypto.subtle.importKey(
    "raw",
    enc.encode(`${env.ADDON_KEY}:${env.SUBSONIC_PASS}`),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"]
  );
}
__name(hmacKey, "hmacKey");
async function sign(env, text) {
  return hex(await crypto.subtle.sign("HMAC", await hmacKey(env), enc.encode(text)));
}
__name(sign, "sign");
async function verify(env, text, sig) {
  if (!/^[0-9a-f]{64}$/.test(sig || "")) return false;
  const bytes = Uint8Array.from(sig.match(/../g), (h) => parseInt(h, 16));
  return crypto.subtle.verify("HMAC", await hmacKey(env), bytes, enc.encode(text));
}
__name(verify, "verify");
function hex(buf) {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
__name(hex, "hex");
function fail(status, message) {
  return Object.assign(new Error(message), { status });
}
__name(fail, "fail");
function json(value, status = 200) {
  return Response.json(value, { status, headers: { "Cache-Control": "no-store" } });
}
__name(json, "json");
export {
  worker_default as default
};
//# sourceMappingURL=worker.js.map
