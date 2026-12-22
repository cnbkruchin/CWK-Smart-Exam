/**
 * ============================================================================
 *  Service Worker — ทำให้ระบบเปิดใช้งานได้แม้อินเทอร์เน็ตขัดข้อง
 * ----------------------------------------------------------------------------
 *  หลักการ
 *   - ไฟล์หน้าเว็บ (HTML/CSS/JS/ไอคอน) : ใช้ของที่เก็บไว้ก่อน แล้วอัปเดตเบื้องหลัง
 *   - คำขอ API : ต่ออินเทอร์เน็ตเสมอ ไม่เก็บสำเนา เพื่อไม่ให้ข้อมูลข้อสอบรั่วไหล
 *   - เปิดหน้าเว็บขณะออฟไลน์ : ส่งหน้าหลักที่เก็บไว้ให้ แล้วให้แอปจัดการต่อ
 * ============================================================================
 */

const VERSION = 'cwk-smart-exam-v2';
const SHELL_CACHE = `${VERSION}-shell`;
const ASSET_CACHE = `${VERSION}-assets`;

/**
 * ไฟล์คงที่เก็บโดยอ้างอิงที่อยู่อย่างเดียว
 * ต้องข้ามการเทียบส่วนหัว Vary เพราะเซิร์ฟเวอร์ส่ง "Vary: Origin" มาจากมิดเดิลแวร์ CORS
 * ซึ่งทำให้หาไฟล์ในแคชไม่เจอเมื่อเบราว์เซอร์ร้องขอด้วยรูปแบบที่ต่างออกไป
 */
const MATCH_OPTIONS = { ignoreVary: true, ignoreSearch: false };

/** ไฟล์หลักที่ต้องมีเพื่อให้เปิดแอปได้แม้ออฟไลน์ */
const SHELL_FILES = [
  '/',
  '/index.html',
  '/offline.html',
  '/css/style.css',
  '/manifest.webmanifest',
  '/js/app.js',
  '/js/api.js',
  '/js/ui.js',
  '/js/charts.js',
  '/js/offline.js',
  '/js/antiCheat.js',
  '/js/pages/login.js',
  '/js/pages/dashboard.js',
  '/js/pages/studentExams.js',
  '/js/pages/examRoom.js',
  '/js/pages/studentResults.js',
  '/js/pages/announcements.js',
  '/js/pages/profile.js',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL_CACHE);
    // เก็บทีละไฟล์ เพื่อไม่ให้ไฟล์เดียวที่พลาดทำให้ติดตั้งล้มเหลวทั้งหมด
    await Promise.all(SHELL_FILES.map(async (url) => {
      try {
        const response = await fetch(url, { cache: 'reload' });
        if (response.ok) await cache.put(url, response);
      } catch { /* ข้ามไฟล์ที่ดึงไม่ได้ */ }
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(
      names.filter((n) => !n.startsWith(VERSION)).map((n) => caches.delete(n))
    );
    await self.clients.claim();
  })());
});

/** ให้หน้าเว็บสั่งอัปเดต Service Worker ได้ทันที */
self.addEventListener('message', (event) => {
  if (event.data === 'skip-waiting') self.skipWaiting();
});

function isApiRequest(url) {
  return url.pathname.startsWith('/api/') ||
         url.pathname.startsWith('/socket.io/') ||
         url.pathname.startsWith('/uploads/');
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // คำขอ API และไฟล์ที่ต้องยืนยันตัวตน : ไม่เก็บสำเนาเด็ดขาด
  if (isApiRequest(url)) return;

  // การเปิดหน้าเว็บ : ลองออนไลน์ก่อน ถ้าไม่ได้ใช้หน้าหลักที่เก็บไว้
  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        return await fetch(request);
      } catch {
        const cache = await caches.open(SHELL_CACHE);
        return (await cache.match('/index.html', MATCH_OPTIONS)) ||
               (await cache.match('/offline.html', MATCH_OPTIONS)) ||
               new Response('ออฟไลน์', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
      }
    })());
    return;
  }

  // ไฟล์คงที่ : ใช้ของที่เก็บไว้ก่อนเพื่อความเร็ว แล้วอัปเดตเบื้องหลัง
  event.respondWith((async () => {
    const cache = await caches.open(
      SHELL_FILES.includes(url.pathname) ? SHELL_CACHE : ASSET_CACHE
    );
    const cached = await cache.match(request, MATCH_OPTIONS);

    const network = fetch(request).then((response) => {
      if (response.ok) cache.put(request, response.clone()).catch(() => {});
      return response;
    }).catch(() => null);

    if (cached) {
      event.waitUntil(network);
      return cached;
    }
    const response = await network;
    if (response) return response;
    return new Response(
      `/* ออฟไลน์: ไม่พบไฟล์ ${url.pathname} ในหน่วยความจำของอุปกรณ์ */`,
      { status: 504, headers: { 'Content-Type': 'text/plain; charset=utf-8' } }
    );
  })());
});
