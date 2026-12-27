const AUTH_COOKIE = "men_video_auth";
const TOKEN_TTL_SEC = 7 * 24 * 60 * 60;
const API_PREFIX = "/my-class/api/men-video";
const ALLOWED_ORIGINS = new Set([
  "https://td.askbible.me",
  "https://class.joshlabs.app",
  "https://my-class.pages.dev",
  "http://localhost:4173",
  "http://127.0.0.1:4173",
  "http://localhost:4174",
  "http://127.0.0.1:4174",
  "http://localhost:8787",
  "http://127.0.0.1:8787",
]);

function corsHeaders(request) {
  const origin = request.headers.get("Origin") || "";
  if (!ALLOWED_ORIGINS.has(origin)) return {};
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Credentials": "true",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    Vary: "Origin",
  };
}

function json(data, status = 200, extraHeaders = {}, request) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...corsHeaders(request),
      ...extraHeaders,
    },
  });
}

function parseCookies(header) {
  const out = {};
  if (!header) return out;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    if (key) out[key] = decodeURIComponent(value);
  }
  return out;
}

function encodeBase64Url(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function decodeBase64Url(value) {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((value.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function hmacSign(secret, message) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message));
  return encodeBase64Url(new Uint8Array(sig));
}

async function createToken(env) {
  const exp = Math.floor(Date.now() / 1000) + TOKEN_TTL_SEC;
  const payload = encodeBase64Url(new TextEncoder().encode(String(exp)));
  const sig = await hmacSign(env.AUTH_SECRET, payload);
  return `${payload}.${sig}`;
}

async function verifyToken(env, token) {
  if (!token || !token.includes(".")) return false;
  const [payload, sig] = token.split(".");
  const expected = await hmacSign(env.AUTH_SECRET, payload);
  if (sig !== expected) return false;
  try {
    const exp = Number(new TextDecoder().decode(decodeBase64Url(payload)));
    return Number.isFinite(exp) && exp > Math.floor(Date.now() / 1000);
  } catch {
    return false;
  }
}

async function readAuthToken(request) {
  const cookies = parseCookies(request.headers.get("Cookie"));
  if (cookies[AUTH_COOKIE]) return cookies[AUTH_COOKIE];

  const url = new URL(request.url);
  const queryToken = url.searchParams.get("token");
  if (queryToken) return queryToken;

  const authHeader = request.headers.get("Authorization") || "";
  if (authHeader.startsWith("Bearer ")) {
    return authHeader.slice(7).trim();
  }
  return "";
}

async function isAuthed(request, env) {
  const token = await readAuthToken(request);
  return verifyToken(env, token);
}

function authCookie(token, url) {
  const secure = url.protocol === "https:" ? "; Secure" : "";
  return `${AUTH_COOKIE}=${encodeURIComponent(token)}; Path=${API_PREFIX}; HttpOnly; SameSite=Lax; Max-Age=${TOKEN_TTL_SEC}${secure}`;
}

function r2KeyForLesson(lessonNum) {
  const n = Number(lessonNum);
  if (!Number.isInteger(n) || n < 1 || n > 99) return null;
  return `men/${String(n).padStart(2, "0")}.mp4`;
}

function parseRangeHeader(rangeHeader, size) {
  if (!rangeHeader || !rangeHeader.startsWith("bytes=")) return null;
  const [startStr, endStr] = rangeHeader.slice(6).split("-");
  let start = Number(startStr);
  let end = endStr ? Number(endStr) : size - 1;
  if (!Number.isFinite(start) || start < 0) start = 0;
  if (!Number.isFinite(end) || end >= size) end = size - 1;
  if (start > end) return null;
  return { offset: start, length: end - start + 1, start, end, size };
}

async function streamVideo(request, env, lessonNum) {
  if (!(await isAuthed(request, env))) {
    return new Response("Unauthorized", { status: 401, headers: { "Cache-Control": "no-store" } });
  }

  const key = r2KeyForLesson(lessonNum);
  if (!key) return new Response("Bad Request", { status: 400 });

  const head = await env.MY_CLASS_MEDIA.head(key);
  if (!head) return new Response("Not Found", { status: 404 });

  const rangeHeader = request.headers.get("Range");
  const range = parseRangeHeader(rangeHeader, head.size);
  const getOptions = range ? { range: { offset: range.offset, length: range.length } } : undefined;
  const object = await env.MY_CLASS_MEDIA.get(key, getOptions);
  if (!object) return new Response("Not Found", { status: 404 });

  const headers = {
    "Content-Type": "video/mp4",
    "Accept-Ranges": "bytes",
    "Cache-Control": "private, no-store",
  };

  if (range) {
    headers["Content-Range"] = `bytes ${range.start}-${range.end}/${range.size}`;
    headers["Content-Length"] = String(range.length);
    return new Response(object.body, { status: 206, headers });
  }

  headers["Content-Length"] = String(head.size);
  return new Response(object.body, { status: 200, headers });
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(request) });
    }

    const url = new URL(request.url);
    if (!url.pathname.startsWith(API_PREFIX)) {
      return new Response("Not Found", { status: 404, headers: corsHeaders(request) });
    }

    const subpath = url.pathname.slice(API_PREFIX.length) || "/";

    if (subpath === "/auth/status" && request.method === "GET") {
      const ok = await isAuthed(request, env);
      return json({ ok }, 200, {}, request);
    }

    if (subpath === "/auth" && request.method === "POST") {
      let body;
      try {
        body = await request.json();
      } catch {
        return json({ ok: false, error: "invalid_json" }, 400, {}, request);
      }

      const password = String(body?.password || "");
      if (!env.MEN_VIDEO_PASSWORD) {
        return json({ ok: false, error: "not_configured" }, 503, {}, request);
      }
      if (password !== env.MEN_VIDEO_PASSWORD) {
        return json({ ok: false, error: "wrong_password" }, 401, {}, request);
      }

      const token = await createToken(env);
      return json({ ok: true, token }, 200, {
        "Set-Cookie": authCookie(token, url),
      }, request);
    }

    const videoMatch = subpath.match(/^\/(\d{1,2})\.mp4$/);
    if (videoMatch && request.method === "GET") {
      const response = await streamVideo(request, env, videoMatch[1]);
      const headers = new Headers(response.headers);
      for (const [key, value] of Object.entries(corsHeaders(request))) {
        headers.set(key, value);
      }
      return new Response(response.body, { status: response.status, headers });
    }

    return new Response("Not Found", { status: 404, headers: corsHeaders(request) });
  },
};
