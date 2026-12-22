/**
 * ============================================================================
 *  ชั้นจัดเก็บไฟล์ — เลือกที่เก็บได้โดยไม่ต้องแก้โค้ดส่วนอื่น
 * ----------------------------------------------------------------------------
 *  STORAGE_DRIVER = local | gcs | drive
 *  ใช้เก็บภาพประกอบข้อสอบ ภาพจากกล้องขณะคุมสอบ และไฟล์สำรองฐานข้อมูล
 *  หากที่เก็บบนคลาวด์ขัดข้อง ระบบจะบันทึกลงเครื่องไว้ก่อนเพื่อไม่ให้ข้อมูลสูญหาย
 * ============================================================================
 */
import * as local from './local.js';
import * as gcs from './gcs.js';
import * as drive from './drive.js';
import { db } from '../db/database.js';

const DRIVERS = { local, gcs, drive };

let activeName = (process.env.STORAGE_DRIVER || 'local').toLowerCase();
if (!DRIVERS[activeName]) {
  console.warn(`[storage] ไม่รู้จัก STORAGE_DRIVER "${activeName}" จึงใช้ local แทน`);
  activeName = 'local';
}

export function driverName() { return activeName; }
export function driverLabel() { return DRIVERS[activeName].label; }
export function availableDrivers() {
  return Object.values(DRIVERS).map((d) => ({ name: d.name, label: d.label }));
}

function recordObject({ key, driver, remote_id: remoteId, content_type: contentType, size }) {
  db.prepare(`
    INSERT INTO storage_objects (key, driver, remote_id, content_type, size)
    VALUES (?,?,?,?,?)
    ON CONFLICT(key) DO UPDATE SET driver=excluded.driver, remote_id=excluded.remote_id,
                                   content_type=excluded.content_type, size=excluded.size
  `).run(key, driver, remoteId ?? null, contentType ?? null, size ?? null);
}

export function lookup(key) {
  return db.prepare('SELECT * FROM storage_objects WHERE key = ?').get(key) || null;
}

/**
 * บันทึกไฟล์
 * @returns {{key:string, driver:string, size:number, fallback:boolean}}
 */
export async function save(key, buffer, { contentType = 'application/octet-stream' } = {}) {
  const driver = DRIVERS[activeName];
  try {
    const result = await driver.save(key, buffer, { contentType });
    recordObject({ ...result, driver: activeName, content_type: contentType });
    return { ...result, driver: activeName, fallback: false };
  } catch (err) {
    if (activeName === 'local') throw err;
    // คลาวด์ขัดข้อง — เก็บลงเครื่องไว้ก่อน แล้วค่อยย้ายขึ้นคลาวด์ภายหลัง
    console.error(`[storage] อัปโหลดขึ้น ${activeName} ไม่สำเร็จ (${err.message}) จึงเก็บไว้ในเครื่องก่อน`);
    const result = await local.save(key, buffer);
    recordObject({ ...result, driver: 'local', content_type: contentType });
    return { ...result, driver: 'local', fallback: true, error: err.message };
  }
}

/** อ่านไฟล์ (ใช้ไดรเวอร์ตามที่บันทึกไว้จริงของไฟล์นั้น) */
export async function read(key) {
  const record = lookup(key);
  const driver = DRIVERS[record?.driver] || DRIVERS[activeName];
  if (driver.name === 'drive') return driver.read(key, record?.remote_id);
  return driver.read(key);
}

export async function remove(key) {
  const record = lookup(key);
  const driver = DRIVERS[record?.driver] || DRIVERS[activeName];
  const removed = driver.name === 'drive'
    ? await driver.remove(key, record?.remote_id)
    : await driver.remove(key);
  db.prepare('DELETE FROM storage_objects WHERE key = ?').run(key);
  return removed;
}

export async function exists(key) {
  const record = lookup(key);
  const driver = DRIVERS[record?.driver] || DRIVERS[activeName];
  return driver.name === 'drive' ? driver.exists(key, record?.remote_id) : driver.exists(key);
}

export function contentTypeOf(key) {
  const ext = key.split('.').pop()?.toLowerCase();
  return {
    jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp',
    gif: 'image/gif', svg: 'image/svg+xml', pdf: 'application/pdf',
    csv: 'text/csv; charset=utf-8', db: 'application/x-sqlite3', json: 'application/json',
  }[ext] || 'application/octet-stream';
}

/** ตรวจสถานะที่เก็บไฟล์ปัจจุบัน */
export async function status() {
  const driver = DRIVERS[activeName];
  const counts = db.prepare(`
    SELECT driver, COUNT(*) AS count, COALESCE(SUM(size),0) AS bytes
    FROM storage_objects GROUP BY driver
  `).all();
  try {
    const result = await driver.check();
    return { driver: activeName, label: driver.label, ok: true, detail: result.detail, objects: counts };
  } catch (err) {
    return { driver: activeName, label: driver.label, ok: false, error: err.message, objects: counts };
  }
}

/**
 * ย้ายไฟล์ที่ยังค้างอยู่ในเครื่องขึ้นคลาวด์ (ใช้หลังเน็ตกลับมาปกติ หรือหลังเปลี่ยนไดรเวอร์)
 */
export async function migratePending({ limit = 200 } = {}) {
  if (activeName === 'local') return { moved: 0, skipped: 0, message: 'ใช้ที่เก็บในเครื่องอยู่แล้ว' };
  const pending = db.prepare(
    "SELECT * FROM storage_objects WHERE driver = 'local' ORDER BY created_at LIMIT ?"
  ).all(limit);

  let moved = 0;
  const errors = [];
  for (const row of pending) {
    try {
      const buffer = await local.read(row.key);
      const result = await DRIVERS[activeName].save(row.key, buffer, {
        contentType: row.content_type || contentTypeOf(row.key),
      });
      recordObject({ ...result, driver: activeName, content_type: row.content_type });
      await local.remove(row.key);
      moved++;
    } catch (err) {
      errors.push(`${row.key}: ${err.message}`);
    }
  }
  return { moved, skipped: pending.length - moved, errors: errors.slice(0, 10) };
}
