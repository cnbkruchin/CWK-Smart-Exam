import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import bcrypt from 'bcryptjs';
import { config } from '../config.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const db = new Database(config.dbFile);

// ประสิทธิภาพ + ความถูกต้องของข้อมูล
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.pragma('busy_timeout = 5000');
db.pragma('synchronous = NORMAL');

/** โหลดโครงสร้างตาราง (idempotent) */
export function initSchema() {
  const sql = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
  db.exec(sql);
  ensureDefaultSettings();
  ensureSuperAdmin();
}

const DEFAULT_SETTINGS = {
  school_name: config.schoolName,
  system_name: 'CWK Smart Exam',
  academic_year: String(new Date().getFullYear() + 543),
  semester: '1',
  logo_url: '',
  contact_email: '',
  // ค่ามาตรฐานระบบป้องกันทุจริต (ใช้เป็นค่าเริ่มต้นตอนสร้างข้อสอบ)
  default_require_fullscreen: '1',
  default_detect_tab_switch: '1',
  default_tab_switch_limit: '3',
  default_violation_limit: '10',
  default_on_limit_action: 'lock',
  // เกณฑ์ตัดสินคุณภาพข้อสอบ
  item_p_min: '0.20',
  item_p_max: '0.80',
  item_r_min: '0.20',
  // นโยบายรหัสผ่าน
  min_password_length: '8',
  allow_student_self_register: '0',
};

function ensureDefaultSettings() {
  const insert = db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO NOTHING'
  );
  const tx = db.transaction((entries) => {
    for (const [k, v] of entries) insert.run(k, v);
  });
  tx(Object.entries(DEFAULT_SETTINGS));
}

/** สร้างบัญชีผู้ดูแลระบบสูงสุด ถ้ายังไม่มีผู้ใช้ในระบบ */
function ensureSuperAdmin() {
  const count = db.prepare("SELECT COUNT(*) AS c FROM users WHERE role = 'admin'").get().c;
  if (count > 0) return;
  const hash = bcrypt.hashSync(config.defaultAdminPass, config.bcryptRounds);
  db.prepare(`
    INSERT INTO users (username, password_hash, role, prefix, first_name, last_name,
                       is_super_admin, must_change_pw, status)
    VALUES (?, ?, 'admin', 'นาย', 'ผู้ดูแล', 'ระบบ', 1, 1, 'active')
  `).run(config.defaultAdminUser, hash);
  console.warn(
    `[db] สร้างบัญชีผู้ดูแลระบบเริ่มต้น: ${config.defaultAdminUser} / ${config.defaultAdminPass} ` +
    '(ต้องเปลี่ยนรหัสผ่านเมื่อเข้าสู่ระบบครั้งแรก)'
  );
}

/* ---------------------------- ตัวช่วยใช้งานทั่วไป ---------------------------- */

export function getSetting(key, fallback = null) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? row.value : fallback;
}

export function getSettings() {
  const rows = db.prepare('SELECT key, value FROM settings').all();
  return Object.fromEntries(rows.map((r) => [r.key, r.value]));
}

export function setSetting(key, value, userId = null) {
  db.prepare(`
    INSERT INTO settings (key, value, updated_at, updated_by)
    VALUES (?, ?, datetime('now'), ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value,
                                   updated_at = excluded.updated_at,
                                   updated_by = excluded.updated_by
  `).run(key, String(value ?? ''), userId);
}

/** บันทึกการใช้งานระบบ */
export function audit(userId, action, entity, entityId, detail, ip) {
  try {
    db.prepare(`
      INSERT INTO audit_logs (user_id, action, entity, entity_id, detail, ip_address)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(
      userId ?? null,
      action,
      entity ?? null,
      entityId ?? null,
      typeof detail === 'string' ? detail : detail ? JSON.stringify(detail) : null,
      ip ?? null
    );
  } catch (err) {
    console.error('[audit] บันทึก log ไม่สำเร็จ:', err.message);
  }
}

/** แจ้งเตือนรายบุคคล */
export function notify(userId, title, message, type = 'info', link = null) {
  db.prepare(`
    INSERT INTO notifications (user_id, title, message, type, link)
    VALUES (?, ?, ?, ?, ?)
  `).run(userId, title, message ?? null, type, link);
}

export function notifyMany(userIds, title, message, type = 'info', link = null) {
  const stmt = db.prepare(`
    INSERT INTO notifications (user_id, title, message, type, link) VALUES (?, ?, ?, ?, ?)
  `);
  const tx = db.transaction((ids) => {
    for (const id of ids) stmt.run(id, title, message ?? null, type, link);
  });
  tx(userIds);
}

export default db;
