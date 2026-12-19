/* ROBOT PWA-LINK — Service Worker tối giản (cho PWA/APK)
 * - Chỉ cache các file giao diện cùng origin (network-first: luôn lấy bản mới nhất khi có mạng).
 * - KHÔNG chặn Firebase, CDN, OSRM, tile bản đồ, luồng camera, file .apk hoặc /.well-known/assetlinks.json (đi thẳng ra mạng).
 */
const CACHE_NAME = "pwa-link-v32";
const SHELL_PATHS = ["", "index.html", "firebase.js", "manifest.json", "icon-192.png", "icon-512.png"];
const SHELL = [
  "./",
  "./index.html",
  "./firebase.js?v=32",
  "./manifest.json?v=32",
  "./icon-192.png?v=32",
  "./icon-512.png?v=32"
];
const BASE_PATHNAME = new URL("./", self.location.href).pathname;
const ALLOWED_PATHNAMES = new Set(SHELL_PATHS.map((p) => BASE_PATHNAME + p));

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
  if (url.pathname.includes("/.well-known/") || url.pathname.endsWith(".apk")) return;
  if (url.origin !== self.location.origin || !ALLOWED_PATHNAMES.has(url.pathname)) return;

  event.respondWith(
    fetch(new Request(req, { cache: "no-store" }))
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

// Nhấn vào thông báo đẩy cục bộ: focus lại tab WebApp/APK đang mở hoặc mở trang chính
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const targetUrl = (event.notification.data && event.notification.data.url) ? event.notification.data.url : "./index.html";
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if ("focus" in client) {
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    })
  );
});
