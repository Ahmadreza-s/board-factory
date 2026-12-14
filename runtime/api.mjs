// scripts/lab/proxy.ts
import { Readable } from "node:stream";

// scripts/lab/access.mjs
var loopback = (host) => ["localhost", "127.0.0.1", "[::1]", "::1"].includes(host);
function publicOrigin(env = process.env) {
  const configured = env.BOARD_FACTORY_PUBLIC_ORIGIN;
  if (!configured) return null;
  let url;
  try {
    url = new URL(configured);
  } catch {
    throw Error("Configure a valid Lab public origin.");
  }
  if (!["http:", "https:"].includes(url.protocol) || url.protocol !== "https:" && !loopback(url.hostname) || url.username || url.password || url.pathname !== "/" || url.search || url.hash)
    throw Error(
      "Configure only the Lab origin, with HTTPS for a shared host and no credentials or path."
    );
  return url.origin;
}

// scripts/lab/proxy.ts
var methods = /* @__PURE__ */ new Set(["GET", "HEAD", "POST", "PATCH", "PUT", "DELETE"]);
var maxRequestBytes = 2 * 1024 * 1024;
function backendAddress(env) {
  const backend = new URL(env.BOARD_FACTORY_LAB_URL || "http://127.0.0.1:8765");
  const loopback2 = ["localhost", "127.0.0.1", "[::1]"].includes(backend.hostname);
  if (!["http:", "https:"].includes(backend.protocol) || !loopback2 && backend.protocol !== "https:" || backend.username || backend.password || backend.search || backend.hash || backend.pathname !== "/")
    throw Error("Configure a root HTTPS Lab service URL, or loopback HTTP for local use.");
  return backend;
}
async function labProxy(request, env = process.env) {
  const url = new URL(request.url);
  if (url.pathname !== "/api/lab" && !url.pathname.startsWith("/api/lab/")) return null;
  if (!methods.has(request.method))
    return Response.json({ detail: "Method not supported" }, { status: 405 });
  const origin = request.headers.get("origin");
  let backend;
  let allowedOrigin;
  try {
    allowedOrigin = publicOrigin(env) || url.origin;
    backend = backendAddress(env);
  } catch (error) {
    return Response.json(
      { detail: error instanceof Error ? error.message : "Invalid Lab configuration." },
      { status: 503 }
    );
  }
  if (origin && origin !== allowedOrigin)
    return Response.json({ detail: "Use the same Lab origin." }, { status: 403 });
  const length = request.headers.get("content-length");
  if (length && (!/^\d+$/.test(length) || Number(length) > maxRequestBytes))
    return Response.json({ detail: "The project request exceeds 2 MiB." }, { status: 413 });
  const headers = new Headers();
  for (const name of ["content-type", "idempotency-key"]) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  if (env.BOARD_FACTORY_LAB_TOKEN)
    headers.set("authorization", "Bearer " + env.BOARD_FACTORY_LAB_TOKEN);
  try {
    let body;
    if (!["GET", "HEAD"].includes(request.method) && request.body) {
      const reader = request.body.getReader();
      const chunks = [];
      let bytes = 0;
      for (; ; ) {
        const next = await reader.read();
        if (next.done) break;
        bytes += next.value.byteLength;
        if (bytes > maxRequestBytes) {
          await reader.cancel();
          return Response.json({ detail: "The project request exceeds 2 MiB." }, { status: 413 });
        }
        chunks.push(next.value);
      }
      body = new Uint8Array(bytes);
      let offset = 0;
      for (const chunk of chunks) {
        body.set(chunk, offset);
        offset += chunk.byteLength;
      }
    }
    const target = new URL(backend);
    target.pathname = url.pathname.slice("/api/lab".length) || "/";
    target.search = url.search;
    const response = await fetch(target, {
      method: request.method,
      headers,
      body,
      redirect: "error",
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(6e4)])
    });
    const outgoing = new Headers({
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff"
    });
    for (const name of [
      "content-type",
      "content-disposition",
      "content-length",
      "etag",
      "x-lab-preview",
      "x-lab-inspection-only"
    ]) {
      const value = response.headers.get(name);
      if (value) outgoing.set(name, value);
    }
    return new Response(response.body, { status: response.status, headers: outgoing });
  } catch {
    return Response.json(
      {
        detail: "The Lab service is unavailable. Start the complete application with npm run dev or npm start."
      },
      { status: 503 }
    );
  }
}
async function api(req, res, url) {
  if (!url.pathname.startsWith("/api/")) return false;
  if (url.pathname !== "/api/lab" && !url.pathname.startsWith("/api/lab/")) {
    res.writeHead(404, { "Content-Type": "application/json" }).end('{"detail":"Unknown Lab endpoint"}');
    return true;
  }
  const controller = new AbortController();
  res.on("close", () => {
    if (!res.writableEnded) controller.abort();
  });
  const headers = new Headers();
  for (const [name, value] of Object.entries(req.headers))
    if (value !== void 0) headers.set(name, Array.isArray(value) ? value.join(", ") : value);
  const init = {
    method: req.method,
    headers,
    signal: controller.signal
  };
  if (!["GET", "HEAD"].includes(req.method || "GET")) {
    init.body = Readable.toWeb(req);
    init.duplex = "half";
  }
  const response = await labProxy(new Request(url, init));
  if (!response) return false;
  res.writeHead(response.status, Object.fromEntries(response.headers));
  if (!response.body || req.method === "HEAD") res.end();
  else
    await new Promise((resolve, reject) => {
      Readable.fromWeb(response.body).on("error", reject).pipe(res).on("finish", resolve).on("error", reject);
    });
  return true;
}
export {
  api,
  backendAddress,
  labProxy
};
