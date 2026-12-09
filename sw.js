importScripts('ocr.js');

const CACHE = 'receipt-v17';
const CORE = ['./', './index.html', './ocr.js', './manifest.json', './icon-192.png', './icon-512.png'];
const LIBS = [
  'https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js',
  'https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js'
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(async c => {
    await c.addAll(CORE);
    await Promise.all(LIBS.map(u => c.add(u).catch(() => {})));
  }));
  self.skipWaiting();
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))));
  self.clients.claim();
});

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  const sameOrigin = url.origin === location.origin;
  const isLib = LIBS.includes(e.request.url);
  if (!sameOrigin && !isLib) return;
  /* 화면과 코드(html, js, json)는 네트워크 우선: 수정 사항이 다음 실행에 바로 반영되고, 오프라인이면 저장본 사용 */
  if (sameOrigin && (e.request.mode === 'navigate' || /\.(html|js|json)$|\/$/.test(url.pathname))) {
    e.respondWith((async () => {
      try {
        const res = await Promise.race([
          fetch(e.request, { cache: 'no-cache' }),
          new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 4000))
        ]);
        if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); }
        return res;
      } catch {
        return (await caches.match(e.request)) || (await caches.match('./index.html')) || Response.error();
      }
    })());
    return;
  }
  e.respondWith(
    caches.match(e.request).then(hit => {
      const net = fetch(e.request).then(res => {
        if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); }
        return res;
      }).catch(() => hit);
      return hit || net;
    })
  );
});

/* 앱을 닫아도 대기 중인 영수증 인식을 이어서 처리(백그라운드 동기화) */
const bc = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('receipts') : null;
self.addEventListener('sync', e => {
  if (e.tag !== 'ocr') return;
  e.waitUntil((async () => {
    const db = await RC.openDB();
    const r = await RC.processPending(db, { concurrency: 2, owner: 'sw', onUpdate: () => bc && bc.postMessage('updated') });
    db.close();
    if (r.netFail) throw new Error('네트워크 복구 후 다시 시도');
  })());
});
