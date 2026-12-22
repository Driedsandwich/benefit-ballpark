// Supply the runtime's worker response header on static hosts without header configuration.
const workerUrl = new URL("runtime/sandbox-worker.js", self.location.href).href;
self.addEventListener("install", (event) => event.waitUntil(self.skipWaiting()));
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));
self.addEventListener("fetch", (event) => {
  if (event.request.url !== workerUrl || !["GET", "HEAD"].includes(event.request.method)) return;
  event.respondWith((async () => {
    const response = await fetch(workerUrl, {
      method: event.request.method, credentials: "omit", redirect: "error", cache: "no-store",
    });
    if (!response.ok) return response;
    const headers = new Headers(response.headers);
    headers.set("Content-Security-Policy", "default-src 'none'; script-src blob:; connect-src 'none'; worker-src 'none'");
    headers.delete("Content-Encoding");
    headers.delete("Content-Length");
    return new Response(response.body, { status: response.status, headers });
  })());
});
