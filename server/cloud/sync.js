/**
 * ============================================================================
 *  การสำรองข้อมูลขึ้นคลาวด์ (Firestore)
 * ----------------------------------------------------------------------------
 *  ใช้รูปแบบ "กล่องขาออก" (outbox) โดยติดตั้งทริกเกอร์ไว้ในฐานข้อมูล
 *  ทุกการเพิ่ม แก้ไข หรือลบข้อมูลจะถูกบันทึกเข้าคิวโดยอัตโนมัติ
 *  จึงไม่ต้องแก้โค้ดส่วนอื่นเลย และไม่มีทางที่ข้อมูลจะหลุดการสำรอง
 *
 *  ระบบยังทำงานได้ตามปกติแม้อินเทอร์เน็ตขัดข้อง — ข้อมูลจะค้างในคิว
 *  แล้วส่งขึ้นคลาวด์ให้เองเมื่อกลับมาออนไลน์
 * ============================================================================
 */
import { db } from '../db/database.js';
import { credentialsAvailable, getProjectId } from './googleAuth.js';
import { commitBatch, listDocuments, ping } from './firestore.js';

/** ตารางที่สำรองขึ้นคลาวด์ พร้อมคอลัมน์ที่ใช้เป็นรหัสเอกสาร */
export const MIRRORED_TABLES = {
  settings:            ['key'],
  users:               ['id'],
  classrooms:          ['id'],
  subjects:            ['id'],
  subject_teachers:    ['subject_id', 'teacher_id'],
  subject_classrooms:  ['subject_id', 'classroom_id'],
  exams:               ['id'],
  exam_sets:           ['id'],
  questions:           ['id'],
  choices:             ['id'],
  exam_set_questions:  ['id'],
  exam_classrooms:     ['exam_id', 'classroom_id'],
  exam_rooms:          ['id'],
  exam_room_proctors:  ['id'],
  exam_candidates:     ['id'],
  attempts:            ['id'],
  answers:             ['id'],
  violations:          ['id'],
  proctor_actions:     ['id'],
  proctor_snapshots:   ['id'],
  announcements:       ['id'],
  item_analysis:       ['id'],
  audit_logs:          ['id'],
};

const state = {
  enabled: String(process.env.CLOUD_SYNC || '').toLowerCase() === 'on',
  online: null,          // null = ยังไม่ได้ตรวจสอบ
  lastSyncAt: null,
  lastError: null,
  syncing: false,
  pushedTotal: 0,
  projectId: null,
};

export function isEnabled() { return state.enabled; }

/* -------------------------------------------------------------------------- */
/* ทริกเกอร์บันทึกการเปลี่ยนแปลงเข้าคิว                                         */
/* -------------------------------------------------------------------------- */

function columnsOf(table) {
  return db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
}

/** นิพจน์สร้างรหัสเอกสารจากคอลัมน์คีย์ */
function docIdExpr(keys, alias) {
  return keys.map((k) => `CAST(${alias}.${k} AS TEXT)`).join(" || ':' || ");
}

/** นิพจน์สร้าง JSON ของทั้งแถว */
function payloadExpr(columns, alias) {
  const pairs = columns.map((c) => `'${c}', ${alias}.${c}`).join(', ');
  return `json_object(${pairs})`;
}

/**
 * ติดตั้งทริกเกอร์สำรองข้อมูลทุกตารางที่กำหนด
 * เรียกซ้ำได้ (ลบของเดิมแล้วสร้างใหม่)
 */
export function installTriggers() {
  const statements = [];
  for (const [table, keys] of Object.entries(MIRRORED_TABLES)) {
    const columns = columnsOf(table);
    if (!columns.length) continue;              // ข้ามตารางที่ยังไม่มีในฐานข้อมูล

    const upsert = (alias) => `
      INSERT INTO cloud_outbox (collection, doc_id, operation, payload)
      VALUES ('${table}', ${docIdExpr(keys, alias)}, 'upsert', ${payloadExpr(columns, alias)})
      ON CONFLICT(collection, doc_id) DO UPDATE SET
        operation = 'upsert',
        payload   = excluded.payload,
        attempts  = 0,
        queued_at = datetime('now');`;

    for (const event of ['INSERT', 'UPDATE']) {
      statements.push(`
        DROP TRIGGER IF EXISTS cloud_sync_${table}_${event.toLowerCase()};
        CREATE TRIGGER cloud_sync_${table}_${event.toLowerCase()}
        AFTER ${event} ON ${table} BEGIN ${upsert('NEW')} END;`);
    }

    statements.push(`
      DROP TRIGGER IF EXISTS cloud_sync_${table}_delete;
      CREATE TRIGGER cloud_sync_${table}_delete
      AFTER DELETE ON ${table} BEGIN
        INSERT INTO cloud_outbox (collection, doc_id, operation, payload)
        VALUES ('${table}', ${docIdExpr(keys, 'OLD')}, 'delete', NULL)
        ON CONFLICT(collection, doc_id) DO UPDATE SET
          operation = 'delete', payload = NULL, attempts = 0, queued_at = datetime('now');
      END;`);
  }

  db.exec(statements.join('\n'));
  return Object.keys(MIRRORED_TABLES).length;
}

/** ถอนทริกเกอร์ทั้งหมด (เมื่อปิดการสำรองข้อมูล) */
export function removeTriggers() {
  const triggers = db.prepare(
    "SELECT name FROM sqlite_master WHERE type='trigger' AND name LIKE 'cloud_sync_%'"
  ).all();
  for (const t of triggers) db.exec(`DROP TRIGGER IF EXISTS ${t.name}`);
  return triggers.length;
}

export function triggerCount() {
  return db.prepare(
    "SELECT COUNT(*) AS c FROM sqlite_master WHERE type='trigger' AND name LIKE 'cloud_sync_%'"
  ).get().c;
}

/* -------------------------------------------------------------------------- */
/* การส่งข้อมูลขึ้นคลาวด์                                                       */
/* -------------------------------------------------------------------------- */

export function pendingCount() {
  return db.prepare('SELECT COUNT(*) AS c FROM cloud_outbox').get().c;
}

/**
 * ส่งข้อมูลในคิวขึ้น Firestore
 * @param {object} options
 * @param {number} options.limit จำนวนรายการสูงสุดต่อรอบ
 */
export async function syncNow({ limit = 900 } = {}) {
  if (!state.enabled) return { skipped: true, reason: 'ปิดการสำรองข้อมูลขึ้นคลาวด์อยู่' };
  if (state.syncing) return { skipped: true, reason: 'กำลังสำรองข้อมูลอยู่' };

  const rows = db.prepare('SELECT * FROM cloud_outbox ORDER BY id LIMIT ?').all(limit);
  if (!rows.length) {
    state.online = state.online ?? true;
    return { pushed: 0, pending: 0 };
  }

  state.syncing = true;
  try {
    const operations = rows.map((row) => ({
      collection: row.collection,
      id: row.doc_id,
      delete: row.operation === 'delete',
      data: row.payload ? JSON.parse(row.payload) : undefined,
    }));

    await commitBatch(operations);

    const remove = db.prepare('DELETE FROM cloud_outbox WHERE id = ?');
    db.transaction(() => { for (const row of rows) remove.run(row.id); })();

    state.online = true;
    state.lastError = null;
    state.lastSyncAt = new Date().toISOString();
    state.pushedTotal += rows.length;
    saveStatus();
    return { pushed: rows.length, pending: pendingCount() };
  } catch (err) {
    state.online = false;
    state.lastError = err.message;
    db.prepare(`
      UPDATE cloud_outbox SET attempts = attempts + 1, last_error = ?
      WHERE id IN (${rows.map(() => '?').join(',')})
    `).run(err.message, ...rows.map((r) => r.id));
    saveStatus();
    return { pushed: 0, pending: pendingCount(), error: err.message };
  } finally {
    state.syncing = false;
  }
}

/**
 * ส่งข้อมูลทั้งหมดขึ้นคลาวด์ใหม่ทั้งชุด
 * ใช้ครั้งแรกที่เปิดใช้งาน หรือเมื่อต้องการสร้างสำเนาบนคลาวด์ใหม่
 */
export async function snapshotAll({ onProgress } = {}) {
  const summary = {};
  for (const [table, keys] of Object.entries(MIRRORED_TABLES)) {
    const columns = columnsOf(table);
    if (!columns.length) continue;
    const rows = db.prepare(`SELECT * FROM ${table}`).all();
    if (!rows.length) { summary[table] = 0; continue; }

    const operations = rows.map((row) => ({
      collection: table,
      id: keys.map((k) => String(row[k])).join(':'),
      data: row,
    }));
    await commitBatch(operations);
    summary[table] = rows.length;
    onProgress?.(table, rows.length);
  }
  state.lastSyncAt = new Date().toISOString();
  state.online = true;
  saveStatus();
  return summary;
}

/**
 * ดึงข้อมูลจากคลาวด์กลับลงฐานข้อมูลในเครื่อง
 * ใช้กรณีกู้คืนระบบหรือย้ายไปเครื่องใหม่
 */
export async function restoreFromCloud({ onProgress, truncate = false } = {}) {
  const summary = {};
  // ปิดทริกเกอร์ชั่วคราว เพื่อไม่ให้การกู้คืนวนกลับขึ้นคลาวด์อีก
  const hadTriggers = triggerCount() > 0;
  if (hadTriggers) removeTriggers();

  try {
    db.pragma('foreign_keys = OFF');
    for (const [table, keys] of Object.entries(MIRRORED_TABLES)) {
      const columns = columnsOf(table);
      if (!columns.length) continue;

      const docs = await listDocuments(table);
      if (truncate) db.prepare(`DELETE FROM ${table}`).run();
      if (!docs.length) { summary[table] = 0; continue; }

      const cols = columns.filter((c) => docs.some((d) => c in d));
      if (!cols.length) { summary[table] = 0; continue; }

      const stmt = db.prepare(`
        INSERT OR REPLACE INTO ${table} (${cols.join(',')})
        VALUES (${cols.map(() => '?').join(',')})
      `);
      db.transaction(() => {
        for (const doc of docs) stmt.run(...cols.map((c) => doc[c] ?? null));
      })();

      summary[table] = docs.length;
      onProgress?.(table, docs.length);
    }
  } finally {
    db.pragma('foreign_keys = ON');
    if (hadTriggers) installTriggers();
  }
  return summary;
}

/* -------------------------------------------------------------------------- */
/* สถานะการเชื่อมต่อ                                                            */
/* -------------------------------------------------------------------------- */

function saveStatus() {
  const set = db.prepare(`
    INSERT INTO cloud_status (key, value, updated_at) VALUES (?,?,datetime('now'))
    ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at
  `);
  set.run('online', state.online === null ? '' : String(state.online));
  set.run('last_sync_at', state.lastSyncAt || '');
  set.run('last_error', state.lastError || '');
  set.run('pushed_total', String(state.pushedTotal));
}

/** สถานะการสำรองข้อมูลสำหรับแสดงผลในหน้าเว็บ */
export function status() {
  return {
    enabled: state.enabled,
    online: state.online,
    project_id: state.projectId,
    pending: state.enabled ? pendingCount() : 0,
    triggers: triggerCount(),
    last_sync_at: state.lastSyncAt,
    last_error: state.lastError,
    pushed_total: state.pushedTotal,
    mirrored_tables: Object.keys(MIRRORED_TABLES).length,
  };
}

/** ตรวจการเชื่อมต่อคลาวด์จริง ๆ */
export async function checkConnection() {
  if (!state.enabled) return { enabled: false, online: false };
  try {
    const result = await ping();
    state.online = true;
    state.lastError = null;
    saveStatus();
    return { enabled: true, online: true, ...result };
  } catch (err) {
    state.online = false;
    state.lastError = err.message;
    saveStatus();
    return { enabled: true, online: false, error: err.message };
  }
}

/**
 * ตรวจว่าฐานข้อมูลในเครื่องว่างเปล่าหรือไม่
 * ใช้ตัดสินว่าควรดึงข้อมูลจากคลาวด์กลับมาหรือไม่ตอนเปิดเซิร์ฟเวอร์
 */
function localDatabaseIsEmpty() {
  const counts = db.prepare(`
    SELECT (SELECT COUNT(*) FROM users)   AS users,
           (SELECT COUNT(*) FROM exams)   AS exams,
           (SELECT COUNT(*) FROM subjects) AS subjects
  `).get();
  // มีเฉพาะบัญชีผู้ดูแลระบบที่ระบบสร้างให้ตอนเริ่มต้น ถือว่ายังว่าง
  return counts.exams === 0 && counts.subjects === 0 && counts.users <= 1;
}

/**
 * กู้ข้อมูลจากคลาวด์ตอนเปิดเซิร์ฟเวอร์
 * จำเป็นเมื่อรันบนบริการที่พื้นที่เก็บข้อมูลไม่ถาวร เช่น Cloud Run
 * ซึ่งไฟล์ในเครื่องจะหายไปทุกครั้งที่สร้างคอนเทนเนอร์ใหม่
 */
async function restoreOnBoot() {
  const mode = String(process.env.CLOUD_RESTORE_ON_BOOT || '').toLowerCase();
  if (mode !== 'on' && mode !== 'if-empty') return null;
  if (mode === 'if-empty' && !localDatabaseIsEmpty()) return null;
  if (mode === 'on' && !localDatabaseIsEmpty()) {
    console.log('[cloud] ฐานข้อมูลในเครื่องมีข้อมูลอยู่แล้ว จึงไม่ดึงจากคลาวด์ทับ');
    return null;
  }

  console.log('[cloud] ฐานข้อมูลในเครื่องว่าง — กำลังดึงข้อมูลจาก Firestore...');
  try {
    const summary = await restoreFromCloud();
    const total = Object.values(summary).reduce((a, b) => a + b, 0);
    console.log(`[cloud] ดึงข้อมูลจากคลาวด์สำเร็จ ${total} รายการ`);
    return { restored: total };
  } catch (err) {
    console.error(`[cloud] ดึงข้อมูลจากคลาวด์ไม่สำเร็จ: ${err.message}`);
    return { error: err.message };
  }
}

/** เริ่มระบบสำรองข้อมูล (เรียกตอนเปิดเซิร์ฟเวอร์) */
export async function initCloudSync() {
  if (!state.enabled) {
    if (triggerCount() > 0) removeTriggers();
    return { enabled: false };
  }

  if (!(await credentialsAvailable())) {
    console.warn(
      '[cloud] เปิดใช้งานการสำรองข้อมูลไว้ แต่ยังไม่พบข้อมูลยืนยันตัวตนของ Google — ' +
      'ระบบจะทำงานต่อโดยเก็บข้อมูลไว้ในคิวจนกว่าจะตั้งค่าเสร็จ (ดู npm run setup:cloud)'
    );
  }

  state.projectId = await getProjectId().catch(() => null);

  // ดึงข้อมูลกลับจากคลาวด์ก่อน แล้วค่อยติดตั้งทริกเกอร์
  const restored = await restoreOnBoot();

  const count = installTriggers();
  console.log(`[cloud] เปิดการสำรองข้อมูลขึ้น Firestore แล้ว (${count} ตาราง, โครงการ ${state.projectId || 'ยังไม่ระบุ'})`);

  // ส่งข้อมูลที่ค้างอยู่ทันทีหนึ่งรอบ
  syncNow().catch(() => {});
  return { enabled: true, tables: count, project_id: state.projectId, restored };
}

export { state as _state };
