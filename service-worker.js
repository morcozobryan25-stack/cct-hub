/* CCT Hub offline cache. Change VERSION whenever you upload new files. */
const VERSION = 'cct-hub-v1';
const OWN = ["./", "index.html", "student.html", "student_portal.js", "manifest.json", "icon-192.png", "icon-512.png", "roster_and_classes.js", "lessons_and_slides.js", "assessment_studio.js", "tos_and_exam_export.js", "grading_and_attendance.js", "analytics_dashboard.js", "google_sync.js", "admin_and_pwa.js"];
const CDN = [
  "https://cdn.jsdelivr.net/npm/chart.js@4.4.1/dist/chart.umd.js",
  "https://cdn.jsdelivr.net/npm/docx@8.5.0/build/index.umd.js",
  "https://cdn.jsdelivr.net/npm/exceljs@4.4.0/dist/exceljs.min.js",
  "https://cdn.jsdelivr.net/npm/jspdf@4.0.0/dist/jspdf.umd.min.js",
  "https://cdn.jsdelivr.net/npm/mammoth@1.8.0/mammoth.browser.min.js",
  "https://cdn.jsdelivr.net/npm/pptxgenjs@3.12.0/dist/pptxgen.bundle.js",
  "https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js",
  "https://cdn.tailwindcss.com/3.4.17",
  "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js",
  "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js"
];
self.addEventListener('install', e => e.waitUntil((async () => {
  const cache = await caches.open(VERSION);
  await cache.addAll(OWN);
  // CDN scripts are fetched one by one, so a single failure does not stop the install
  await Promise.allSettled(CDN.map(async url => cache.put(url, await fetch(url, { mode: 'no-cors' }))));
  await self.skipWaiting();
})()));
self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const key of await caches.keys()) if (key !== VERSION) await caches.delete(key);
  await self.clients.claim();
})()));
self.addEventListener('fetch', e => {
  const { request } = e, url = new URL(request.url);
  const mine = url.origin === location.origin, library = CDN.includes(request.url);
  if (request.method !== 'GET' || (!mine && !library)) return; // sync traffic is never cached
  e.respondWith((async () => {
    const cache = await caches.open(VERSION), saved = await cache.match(request, { ignoreSearch: mine });
    if (library && saved) return saved;
    try { // own files: newest first, cache when offline
      const fresh = await fetch(request);
      if (fresh.ok || fresh.type === 'opaque') cache.put(request, fresh.clone());
      return fresh;
    } catch (err) { if (saved) return saved; throw err; }
  })());
});
