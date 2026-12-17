/* ROBOT PWA-LINK — Service Worker tối giản (cho PWA/APK)
 * - Chỉ cache các file giao diện cùng origin (network-first: luôn lấy bản mới nhất khi có mạng).
 * - KHÔNG chặn Firebase, CDN, OSRM, tile bản đồ, luồng camera (đi thẳng ra mạng).
 */
const CACHE_NAME = "pwa-link-v11";
const SHELL = ["./", "./index.html", "./firebase.js", "./manifest.json", "./icon-192.png", "./icon-512.png"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL.map((path) => new Request(path, { cache: "reload" })))).catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith("pwa-link-") && k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || !SHELL.some((path) => new URL(path, self.location.href).href === url.href)) return;

  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => {});
        }
        return res;
      })
      .catch(() => caches.match(req).then((hit) => hit || (req.mode === "navigate" ? caches.match("./index.html") : Response.error())))
  );
});
