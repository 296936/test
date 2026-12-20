'use strict';
importScripts('coll/media.js?v=87898eef8ade', 'media-store.js?v=121e435225dd');

self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));

// The media element seeks with byte ranges. Only complete files live in Cache Storage.
async function partial(response, range) {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(range);
  if (!match || (!match[1] && !match[2])) return response;
  const blob = await response.blob();
  const start = match[1] ? Number(match[1]) : Math.max(0, blob.size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(Number(match[2]), blob.size - 1) : blob.size - 1;
  if (start > end) {
    return new Response(null, {status: 416, headers: {'Content-Range': 'bytes */' + blob.size}});
  }
  return new Response(blob.slice(start, end + 1), {
    status: 206,
    headers: {
      'Accept-Ranges': 'bytes',
      'Content-Range': 'bytes ' + start + '-' + end + '/' + blob.size,
      'Content-Length': String(end - start + 1),
      'Content-Type': blob.type || 'application/octet-stream',
    },
  });
}

self.addEventListener('fetch', event => {
  const {request} = event;
  if (request.method !== 'GET') return;
  const key = tv2Media.lookup(request.url);
  if (!key) return;
  event.respondWith((async () => {
    try {
      const cached = await caches.match(key, {cacheName: tv2Media.name});
      if (tv2Media.complete(cached)) {
        const range = request.headers.get('Range');
        const response = range ? await partial(cached, range) : cached;
        if (event.clientId) {
          event.waitUntil(self.clients.get(event.clientId).then(client =>
            client?.postMessage({type: 'tv2-cache-hit', key})).catch(() => {}));
        }
        return response;
      }
    } catch (_) { /* Storage or range read failed. Preserve the original streaming request. */ }
    return fetch(request);
  })());
});
