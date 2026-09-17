import 'dotenv/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';
import fs from 'node:fs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(__dirname, '..');

const DATA_DIR = process.env.DATA_DIR || path.join(ROOT, 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });

/** สร้าง/อ่าน JWT secret แบบถาวร เพื่อไม่ให้ผู้ใช้หลุด session ทุกครั้งที่รีสตาร์ท */
function resolveJwtSecret() {
  if (process.env.JWT_SECRET) return process.env.JWT_SECRET;
  const keyFile = path.join(DATA_DIR, '.jwt-secret');
  try {
    if (fs.existsSync(keyFile)) return fs.readFileSync(keyFile, 'utf8').trim();
  } catch { /* ignore */ }
  const secret = crypto.randomBytes(48).toString('hex');
  try {
    fs.writeFileSync(keyFile, secret, { mode: 0o600 });
    console.warn('[config] ไม่พบ JWT_SECRET ใน .env จึงสร้างใหม่อัตโนมัติที่ data/.jwt-secret');
  } catch { /* ignore */ }
  return secret;
}

export const config = {
  env: process.env.NODE_ENV || 'development',
  port: Number(process.env.PORT || 3000),
  host: process.env.HOST || '0.0.0.0',
  dataDir: DATA_DIR,
  dbFile: process.env.DB_FILE || path.join(DATA_DIR, 'cwk-smart-exam.db'),
  uploadDir: process.env.UPLOAD_DIR || path.join(ROOT, 'uploads'),
  publicDir: path.join(ROOT, 'public'),

  jwtSecret: resolveJwtSecret(),
  jwtExpires: process.env.JWT_EXPIRES || '12h',

  // ความปลอดภัยการเข้าสู่ระบบ
  maxFailedLogins: Number(process.env.MAX_FAILED_LOGINS || 5),
  lockMinutes: Number(process.env.LOCK_MINUTES || 15),
  bcryptRounds: Number(process.env.BCRYPT_ROUNDS || 10),

  // ค่าเริ่มต้นบัญชีผู้ดูแลระบบ (ใช้ครั้งแรกเท่านั้น)
  defaultAdminUser: process.env.ADMIN_USERNAME || 'admin',
  defaultAdminPass: process.env.ADMIN_PASSWORD || 'Admin@1234',

  timezone: process.env.TZ_NAME || 'Asia/Bangkok',
  schoolName: process.env.SCHOOL_NAME || 'โรงเรียนสาธิตตัวอย่าง',
};

/** คะแนนความเสี่ยงของพฤติกรรมทุจริตแต่ละประเภท */
export const VIOLATION_RULES = {
  tab_switch:        { points: 5, severity: 'high',     label: 'สลับแท็บ/สลับหน้าจอ' },
  window_blur:       { points: 4, severity: 'high',     label: 'ออกจากหน้าต่างข้อสอบ' },
  fullscreen_exit:   { points: 5, severity: 'high',     label: 'ออกจากโหมดเต็มหน้าจอ' },
  devtools_open:     { points: 8, severity: 'critical', label: 'เปิดเครื่องมือนักพัฒนา (DevTools)' },
  copy:              { points: 4, severity: 'medium',   label: 'พยายามคัดลอกข้อความ' },
  cut:               { points: 4, severity: 'medium',   label: 'พยายามตัดข้อความ' },
  paste:             { points: 5, severity: 'high',     label: 'พยายามวางข้อความ' },
  right_click:       { points: 1, severity: 'low',      label: 'คลิกขวา' },
  print_attempt:     { points: 6, severity: 'critical', label: 'พยายามสั่งพิมพ์/บันทึกหน้า' },
  screenshot_attempt:{ points: 6, severity: 'critical', label: 'พยายามจับภาพหน้าจอ' },
  search_shortcut:   { points: 5, severity: 'high',     label: 'พยายามค้นหาข้อมูล (Ctrl+F / Ctrl+E)' },
  new_tab_attempt:   { points: 6, severity: 'critical', label: 'พยายามเปิดแท็บ/หน้าต่างใหม่' },
  navigation_attempt:{ points: 4, severity: 'high',     label: 'พยายามออกจากหน้าข้อสอบ' },
  multi_session:     { points: 10,severity: 'critical', label: 'เข้าสอบจากหลายอุปกรณ์/หลายแท็บ' },
  heartbeat_lost:    { points: 3, severity: 'medium',   label: 'ขาดการเชื่อมต่อระหว่างสอบ' },
  window_resize:     { points: 1, severity: 'low',      label: 'ย่อ/ปรับขนาดหน้าต่าง' },
  mouse_leave:       { points: 1, severity: 'low',      label: 'เมาส์ออกนอกพื้นที่ข้อสอบ' },
  rapid_answer:      { points: 2, severity: 'medium',   label: 'ตอบเร็วผิดปกติ' },
  idle_timeout:      { points: 1, severity: 'low',      label: 'ไม่มีการเคลื่อนไหวนานผิดปกติ' },
  answer_flip_flop:  { points: 2, severity: 'medium',   label: 'เปลี่ยนคำตอบถี่ผิดปกติ' },
  ip_changed:        { points: 6, severity: 'critical', label: 'เปลี่ยนเครือข่าย/IP ระหว่างสอบ' },
};

/** ระดับความเสี่ยงจากคะแนนสะสม */
export const RISK_LEVELS = [
  { min: 0,  max: 4,        key: 'normal',   label: 'ปกติ',        color: '#16a34a' },
  { min: 5,  max: 14,       key: 'watch',    label: 'เฝ้าระวัง',    color: '#ca8a04' },
  { min: 15, max: 29,       key: 'high',     label: 'เสี่ยงสูง',    color: '#ea580c' },
  { min: 30, max: Infinity, key: 'critical', label: 'เสี่ยงมาก',    color: '#dc2626' },
];

export function riskLevel(score) {
  return RISK_LEVELS.find((l) => score >= l.min && score <= l.max) || RISK_LEVELS[0];
}
