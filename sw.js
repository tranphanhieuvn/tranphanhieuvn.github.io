/* ROBOT PWA-LINK — Service Worker tối giản (cho PWA/APK)
 * - Chỉ cache các file giao diện cùng origin (network-first: luôn lấy bản mới nhất khi có mạng).
 * - KHÔNG chặn Firebase, CDN, OSRM, tile bản đồ, luồng camera (đi thẳng ra mạng).
 */
const CACHE_NAME = "pwa-link-v5";
const SHELL = ["./", "./index.html", "./firebase.js", "./manifest.json", "./logo_truong.png", "./icon-192.png", "./icon-512.png"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL)).catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // Firebase, CDN, camera LAN... đi thẳng ra mạng

  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => {});
        }
        return res;
      })
      .catch(() => caches.match(req).then((hit) => hit || caches.match("./index.html")))
  );
});
