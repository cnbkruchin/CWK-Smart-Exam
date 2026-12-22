/**
 * ============================================================================
 *  ระบบทำงานขณะออฟไลน์
 * ----------------------------------------------------------------------------
 *  - ตรวจสถานะการเชื่อมต่อจริง (ไม่เชื่อ navigator.onLine อย่างเดียว
 *    เพราะบางเครือข่ายของโรงเรียนเชื่อมต่อได้แต่ออกอินเทอร์เน็ตไม่ได้)
 *  - เก็บคำตอบและบันทึกพฤติกรรมไว้ในเครื่องเมื่อเน็ตหลุด แล้วส่งให้เองเมื่อกลับมา
 *  - เก็บชุดข้อสอบไว้ เพื่อให้รีเฟรชหน้าขณะออฟไลน์แล้วยังทำข้อสอบต่อได้
 * ============================================================================
 */

const DB_NAME = 'cwk-smart-exam';
const DB_VERSION = 1;
const STORE_QUEUE = 'queue';
const STORE_PAPERS = 'papers';

const PING_URL = '/api/cloud/ping';
const PING_INTERVAL_ONLINE = 25000;
const PING_INTERVAL_OFFLINE = 6000;

let dbPromise = null;
let pingTimer = null;
let flushing = false;

const state = {
  online: navigator.onLine,
  pending: 0,
  lastChangeAt: Date.now(),
  checking: false,
};

const listeners = new Set();

/* ------------------------------ ฐานข้อมูลในเครื่อง ------------------------------ */

function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    let request;
    try {
      request = indexedDB.open(DB_NAME, DB_VERSION);
    } catch (err) {
      reject(err);
      return;
    }
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_QUEUE)) {
        const store = db.createObjectStore(STORE_QUEUE, { keyPath: 'id', autoIncrement: true });
        store.createIndex('dedupe', 'dedupe', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_PAPERS)) {
        db.createObjectStore(STORE_PAPERS, { keyPath: 'attempt_id' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  }).catch((err) => {
    console.warn('[offline] เปิดฐานข้อมูลในเครื่องไม่ได้:', err?.message);
    dbPromise = null;
    return null;
  });
  return dbPromise;
}

function tx(db, store, mode, fn) {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(store, mode);
    const objectStore = transaction.objectStore(store);
    let result;
    try { result = fn(objectStore); } catch (err) { reject(err); return; }
    transaction.oncomplete = () => resolve(result?.result ?? result);
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
  });
}

/* --------------------------------- คิวงาน --------------------------------- */

/**
 * เก็บคำขอไว้ส่งภายหลัง
 * @param {object} item
 * @param {string} item.method
 * @param {string} item.path เส้นทาง API (ไม่รวม /api)
 * @param {object} item.body
 * @param {string} [item.dedupe] คีย์สำหรับรวมรายการซ้ำ เช่น คำตอบข้อเดียวกัน
 * @param {string} [item.kind] ประเภทงาน ใช้แสดงผล
 */
export async function enqueue({ method, path, body, dedupe = null, kind = 'other' }) {
  const db = await openDb();
  if (!db) return false;

  const record = { method, path, body, dedupe, kind, queued_at: new Date().toISOString() };

  await tx(db, STORE_QUEUE, 'readwrite', (store) => {
    if (dedupe) {
      // ตอบข้อเดิมซ้ำให้ทับรายการเดิม ส่งขึ้นเซิร์ฟเวอร์ครั้งเดียวพอ
      const index = store.index('dedupe');
      const cursorRequest = index.openCursor(IDBKeyRange.only(dedupe));
      cursorRequest.onsuccess = () => {
        const cursor = cursorRequest.result;
        if (cursor) {
          cursor.update({ ...record, id: cursor.value.id });
        } else {
          store.add(record);
        }
      };
      return cursorRequest;
    }
    return store.add(record);
  });

  await refreshPending();
  return true;
}

export async function queuedItems() {
  const db = await openDb();
  if (!db) return [];
  return tx(db, STORE_QUEUE, 'readonly', (store) => store.getAll());
}

async function removeItem(id) {
  const db = await openDb();
  if (!db) return;
  await tx(db, STORE_QUEUE, 'readwrite', (store) => store.delete(id));
}

async function refreshPending() {
  const db = await openDb();
  if (!db) return 0;
  const count = await tx(db, STORE_QUEUE, 'readonly', (store) => store.count());
  if (count !== state.pending) {
    state.pending = count;
    notify();
  }
  return count;
}

export function pendingCount() { return state.pending; }

/**
 * ส่งงานที่ค้างอยู่ทั้งหมดขึ้นเซิร์ฟเวอร์
 * @returns {{sent:number, dropped:number, failed:number}}
 */
export async function flush({ token } = {}) {
  if (flushing || !state.online) return { sent: 0, dropped: 0, failed: 0, skipped: true };
  flushing = true;
  const result = { sent: 0, dropped: 0, failed: 0 };

  try {
    const items = (await queuedItems()).sort((a, b) => a.id - b.id);
    for (const item of items) {
      try {
        const headers = { 'Content-Type': 'application/json' };
        const auth = token || localStorage.getItem('cwk_token');
        if (auth) headers.Authorization = `Bearer ${auth}`;

        const res = await fetch(`/api${item.path}`, {
          method: item.method,
          headers,
          body: item.body === undefined ? undefined : JSON.stringify(item.body),
        });

        if (res.ok) {
          await removeItem(item.id);
          result.sent++;
        } else if (res.status >= 400 && res.status < 500) {
          // เซิร์ฟเวอร์ปฏิเสธถาวร (เช่น หมดเวลาสอบ หรือถูกล็อก) — ไม่ต้องลองซ้ำ
          await removeItem(item.id);
          result.dropped++;
        } else {
          result.failed++;
          break;    // เซิร์ฟเวอร์มีปัญหา หยุดไว้ก่อนแล้วค่อยลองใหม่
        }
      } catch {
        // เน็ตหลุดอีกครั้ง — คงรายการไว้ในคิว
        result.failed++;
        setOnline(false);
        break;
      }
    }
  } finally {
    flushing = false;
    await refreshPending();
  }
  return result;
}

/* ------------------------------ ชุดข้อสอบในเครื่อง ------------------------------ */

/** เก็บชุดข้อสอบไว้ เพื่อให้ทำต่อได้แม้รีเฟรชหน้าขณะออฟไลน์ */
export async function savePaper(attemptId, payload) {
  const db = await openDb();
  if (!db) return false;
  await tx(db, STORE_PAPERS, 'readwrite', (store) =>
    store.put({ attempt_id: attemptId, saved_at: new Date().toISOString(), payload }));
  return true;
}

export async function loadPaper(attemptId) {
  const db = await openDb();
  if (!db) return null;
  const row = await tx(db, STORE_PAPERS, 'readonly', (store) => store.get(attemptId));
  return row?.payload || null;
}

export async function clearPaper(attemptId) {
  const db = await openDb();
  if (!db) return;
  await tx(db, STORE_PAPERS, 'readwrite', (store) => store.delete(attemptId));
}

/* ------------------------------ สถานะการเชื่อมต่อ ------------------------------ */

function notify() {
  const snapshot = { online: state.online, pending: state.pending, checking: state.checking };
  for (const listener of listeners) {
    try { listener(snapshot); } catch { /* ไม่ให้ตัวรับฟังตัวใดทำให้ระบบล่ม */ }
  }
}

export function subscribe(listener) {
  listeners.add(listener);
  listener({ online: state.online, pending: state.pending, checking: state.checking });
  return () => listeners.delete(listener);
}

export function isOnline() { return state.online; }

function setOnline(value) {
  if (state.online === value) return;
  state.online = value;
  state.lastChangeAt = Date.now();
  notify();
  schedulePing();
  if (value) flush().catch(() => {});
}

/** ตรวจการเชื่อมต่อจริงด้วยการเรียกเซิร์ฟเวอร์ */
export async function checkConnection() {
  if (!navigator.onLine) { setOnline(false); return false; }
  state.checking = true;
  notify();
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const res = await fetch(`${PING_URL}?t=${Date.now()}`, {
      cache: 'no-store', signal: controller.signal,
    });
    clearTimeout(timer);
    setOnline(res.ok);
    return res.ok;
  } catch {
    setOnline(false);
    return false;
  } finally {
    state.checking = false;
    notify();
  }
}

function schedulePing() {
  clearInterval(pingTimer);
  pingTimer = setInterval(
    () => checkConnection(),
    state.online ? PING_INTERVAL_ONLINE : PING_INTERVAL_OFFLINE
  );
}

/** เริ่มระบบตรวจสถานะการเชื่อมต่อ */
export function initOffline() {
  window.addEventListener('online', () => checkConnection());
  window.addEventListener('offline', () => setOnline(false));
  // กลับมาที่หน้าเว็บอีกครั้ง ให้ตรวจสถานะทันที
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) checkConnection();
  });

  refreshPending().catch(() => {});
  checkConnection();
  schedulePing();
}

export const offlineState = state;
